/*
 * simhost - runs an ATmega1284P firmware (.elf) on libsimavr and talks to the
 * web server via line based commands on stdin and JSON lines on stdout.
 *
 * Responsibilities (everything that needs cycle accuracy lives here):
 *   - AVR core + peripherals (libsimavr)
 *   - pin level bookkeeping, edge log, duty measurement
 *   - external input levels (resolved by the browser from the breadboard netlist)
 *   - HD44780 LCD model with datasheet timing checks (needs synchronous reads)
 *   - scheduled input sequences / pulse generators (in simulated time)
 *   - breakpoints, single stepping, real-time throttling
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdint.h>
#include <poll.h>
#include <time.h>
#include <unistd.h>
#include <signal.h>

#include "sim_avr.h"
#include "sim_elf.h"
#include "avr_ioport.h"
#include "sim_irq.h"
#include "sim_io.h"
#include "sim_cycle_timers.h"

#define NPINS 32
#define MAXEDGES 4096
#define MAXBP 32

static avr_t *avr;
static uint32_t F = 20000000;

/* ------------------------------------------------------------------ utils */
static uint64_t wall_ns(void) {
	struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts);
	return (uint64_t)ts.tv_sec * 1000000000ull + ts.tv_nsec;
}
static uint64_t ns_to_cyc(double ns) { return (uint64_t)(ns * F / 1e9 + 0.999999); }
static double cyc_to_ns(uint64_t c) { return (double)c * 1e9 / F; }

static char obuf[1 << 18];
static void emit(const char *s) { fputs(s, stdout); fputc('\n', stdout); fflush(stdout); }

static void json_str(char *dst, size_t n, const char *s) {
	size_t o = 0;
	for (; *s && o + 7 < n; s++) {
		unsigned char c = *s;
		if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = c; }
		else if (c == '\n') { dst[o++] = '\\'; dst[o++] = 'n'; }
		else if (c < 32) { o += snprintf(dst + o, 7, "\\u%04x", c); }
		else dst[o++] = c;
	}
	dst[o] = 0;
}

/* warnings are rate limited per key (once per 500 ms of wall time) */
static struct { char key[32]; uint64_t last; } warnkeys[32];
static void warn(const char *key, const char *fmt, ...) {
	uint64_t now = wall_ns(); int slot = -1;
	for (int i = 0; i < 32; i++) {
		if (!strcmp(warnkeys[i].key, key)) { slot = i; break; }
		if (!warnkeys[i].key[0] && slot < 0) slot = i;
	}
	if (slot < 0) slot = 0;
	if (!strcmp(warnkeys[slot].key, key) && now - warnkeys[slot].last < 500000000ull) return;
	snprintf(warnkeys[slot].key, 32, "%s", key); warnkeys[slot].last = now;
	char msg[400], esc[900], line[1200];
	va_list ap; va_start(ap, fmt); vsnprintf(msg, sizeof msg, fmt, ap); va_end(ap);
	json_str(esc, sizeof esc, msg);
	snprintf(line, sizeof line, "{\"t\":\"warn\",\"k\":\"%s\",\"cyc\":%llu,\"msg\":\"%s\"}",
	         key, (unsigned long long)avr->cycle, esc);
	emit(line);
}

/* ------------------------------------------------------------ pin state */
static avr_irq_t *pin_irq[NPINS];
static int8_t ext[NPINS];        /* external drive: -1 = floating, 0, 1 */
static uint8_t lvl[NPINS];       /* actual level seen on the pin */
static uint8_t owned[NPINS];     /* pin data driven by the LCD model */
static uint64_t hi_acc[NPINS], last_chg[NPINS], win_start;

struct edge { uint64_t c; uint8_t pin, l; };
static struct edge edges[MAXEDGES];
static int nedges, dropped;

static int pin_index(const char *s) {
	if (!s || s[0] < 'A' || s[0] > 'D' || s[1] < '0' || s[1] > '7') return -1;
	return (s[0] - 'A') * 8 + (s[1] - '0');
}
static inline uint8_t reg_ddr(int p)  { return avr->data[0x21 + 3 * p]; }
static inline uint8_t reg_port(int p) { return avr->data[0x22 + 3 * p]; }

static void apply_inputs(int p) {
	uint8_t ddr = reg_ddr(p), port = reg_port(p);
	int pud = (avr->data[0x55] >> 4) & 1;                 /* MCUCR.PUD */
	for (int b = 0; b < 8; b++) {
		if (ddr & (1 << b)) continue;                         /* output */
		int idx = p * 8 + b, e = ext[idx], eff;
		if (e < 0) eff = (((port >> b) & 1) && !pud) ? 1 : 0;    /* internal pull-up */
		else eff = e;
		avr_raise_irq(pin_irq[idx], eff);
		uint8_t *pin = &avr->data[0x20 + 3 * p];            /* keep PINx in sync */
		if (((*pin >> b) & 1) != eff) *pin = (*pin & ~(1 << b)) | (eff << b);
	}
}
static void apply_all(void) { for (int p = 0; p < 4; p++) apply_inputs(p); }

/* ------------------------------------------------------------ HD44780 LCD */
static struct {
	int on;                       /* configured */
	int rs, rw, e, vdc, d[4];     /* pin indices, vdc -1 = tied to Vcc */
	int powered; uint64_t ready;
	int e_hi; uint64_t t_rise, t_prev_rise, t_ctl;
	int rs_l, rw_l;
	int iface8, ph, rph; uint8_t hi, rd_full;   /* ph: write nibble phase, rph: read nibble phase */      /* hi = pending write nibble, rd_full = byte being read out */
	uint8_t dd[128], cg[64];
	int addr, is_cg, inc, shift, disp_on, cur_on, blink, two_lines, font5x10, dshift;
	uint64_t busy_until;
	int dirty; int read_phase; uint8_t read_val;
	uint64_t drive_gen;
} lcd;

static void lcd_reset_state(void) {
	memset(lcd.dd, 0x20, sizeof lcd.dd); memset(lcd.cg, 0, sizeof lcd.cg);
	lcd.addr = 0; lcd.is_cg = 0; lcd.inc = 1; lcd.shift = 0; lcd.disp_on = 0; lcd.cur_on = 0; lcd.blink = 0;
	lcd.two_lines = 0; lcd.font5x10 = 0; lcd.dshift = 0; lcd.iface8 = 1; lcd.ph = 0; lcd.rph = 0;
	lcd.dirty = 1;
}
static int lcd_dbg = 0;
static int lcd_busy(void) { return avr->cycle < lcd.busy_until; }

static void lcd_release_data(void) {
	for (int i = 0; i < 4; i++) { int k = lcd.d[i]; if (k >= 0 && ext[k] != -1) { ext[k] = -1; } }
	for (int p = 0; p < 4; p++) apply_inputs(p);
}
static void addr_step(int dir) {
	if (lcd.is_cg) { lcd.addr = (lcd.addr + dir) & 0x3f; return; }
	lcd.addr = (lcd.addr + dir) & 0x7f;
	if (lcd.two_lines) {                      /* valid: 00-27, 40-67 */
		if (dir > 0 && lcd.addr == 0x28) lcd.addr = 0x40;
		else if (dir > 0 && lcd.addr == 0x68) lcd.addr = 0x00;
		else if (dir < 0 && lcd.addr == 0x3f) lcd.addr = 0x27;
		else if (dir < 0 && lcd.addr == 0x7f) lcd.addr = 0x67;
	} else {
		if (dir > 0 && lcd.addr == 0x50) lcd.addr = 0;
		else if (dir < 0 && lcd.addr == 0x7f) lcd.addr = 0x4f;
	}
}
static void lcd_exec(int rs, uint8_t v) {
	if (lcd_dbg) fprintf(stderr, "[%8.3f ms] EXEC rs=%d 0x%02X\n", cyc_to_ns(avr->cycle) / 1e6, rs, v);
	uint64_t us37 = ns_to_cyc(37000 + 4000), ms152 = ns_to_cyc(1520000);
	if (lcd_busy()) { warn("lcd-busy", "LCD: %s 0x%02X written while busy flag set - ignored by real display (poll BF or wait)", rs ? "data" : "command", v); return; }
	uint64_t dur = us37;
	if (rs) {
		if (lcd.is_cg) lcd.cg[lcd.addr & 63] = v & 0x1f; else lcd.dd[lcd.addr & 127] = v;
		if (!lcd.is_cg && lcd.shift) lcd.dshift += lcd.inc ? -1 : 1;
		addr_step(lcd.inc ? 1 : -1);
	} else if (v & 0x80) { lcd.is_cg = 0; lcd.addr = v & 0x7f; }
	else if (v & 0x40) { lcd.is_cg = 1; lcd.addr = v & 0x3f; }
	else if (v & 0x20) {
		int dl = (v >> 4) & 1;
		if (lcd.iface8 && !dl) { lcd.iface8 = 0; lcd.ph = 0; lcd.rph = 0; }
		lcd.two_lines = (v >> 3) & 1; lcd.font5x10 = (v >> 2) & 1;
	} else if (v & 0x10) {
		int sc = (v >> 3) & 1, rl = (v >> 2) & 1;
		if (sc) lcd.dshift += rl ? 1 : -1; else addr_step(rl ? 1 : -1);
	} else if (v & 0x08) { lcd.disp_on = (v >> 2) & 1; lcd.cur_on = (v >> 1) & 1; lcd.blink = v & 1; }
	else if (v & 0x04) { lcd.inc = (v >> 1) & 1; lcd.shift = v & 1; }
	else if (v & 0x02) { lcd.addr = 0; lcd.is_cg = 0; lcd.dshift = 0; dur = ms152; }
	else if (v & 0x01) { memset(lcd.dd, 0x20, sizeof lcd.dd); lcd.addr = 0; lcd.is_cg = 0; lcd.inc = 1; lcd.dshift = 0; dur = ms152; }
	lcd.busy_until = avr->cycle + dur; lcd.dirty = 1;
}
static void lcd_nibble_in(int rs, uint8_t nib) {
	if (lcd_dbg) fprintf(stderr, "[%8.3f ms] W nib rs=%d 0x%X iface8=%d ph=%d busy=%d\n", cyc_to_ns(avr->cycle) / 1e6, rs, nib, lcd.iface8, lcd.ph, lcd_busy());
	if (!lcd.powered) { warn("lcd-off", "LCD: access while VDC is low - display is not powered"); return; }
	if (avr->cycle < lcd.ready) { warn("lcd-notready", "LCD: write during the display's power-up reset (BF = 1) - ignored"); return; }
	if (lcd.iface8) {                       /* 8-bit interface: one E pulse = one instruction, D3..D0 not connected */
		if (lcd_busy()) return;
		lcd_exec(rs, (uint8_t)(nib << 4));
		return;
	}
	/* 4-bit interface: first pulse = high nibble, second = low nibble. A read access discards a pending high nibble. */
	if (lcd.ph == 0) lcd.hi = nib;
	else lcd_exec(rs, (uint8_t)((lcd.hi << 4) | nib));
	lcd.ph ^= 1;
}
static avr_cycle_count_t lcd_drive_cb(avr_t *a, avr_cycle_count_t when, void *param) {
	if ((uint64_t)(uintptr_t)param != lcd.drive_gen || !lcd.e_hi || !lcd.rw_l) return 0;
	for (int i = 0; i < 4; i++) {
		int k = lcd.d[i]; if (k < 0) continue;
		if (reg_ddr(k / 8) & (1 << (k % 8))) { warn("lcd-contention", "Bus contention: MCU drives D%d while LCD outputs data (RW=1)", i + 4); continue; }
		ext[k] = (lcd.read_val >> i) & 1;
	}
	for (int p = 0; p < 4; p++) apply_inputs(p);
	return 0;
}
static void lcd_edge(int idx, int l) {
	if (!lcd.on) return;
	uint64_t now = avr->cycle;
	if (lcd_dbg) { static double t0 = -1, t1 = -1; if (t0 < 0) { t0 = getenv("LCD_T0") ? atof(getenv("LCD_T0")) : 0; t1 = getenv("LCD_T1") ? atof(getenv("LCD_T1")) : 0; }
		double ms = cyc_to_ns(now) / 1e6; if (t1 > 0 && ms >= t0 && ms <= t1) fprintf(stderr, "  %9.3f us  pin%d=%d\n", ms * 1000, idx, l); }
	if (idx == lcd.vdc || (lcd.vdc < 0 && 0)) {
		if (l && !lcd.powered) { lcd.powered = 1; lcd.ready = now + ns_to_cyc(15e6); lcd_reset_state(); lcd.busy_until = lcd.ready; }
		if (!l && lcd.powered) { lcd.powered = 0; lcd.dirty = 1; }
		return;
	}
	if (idx == lcd.rs || idx == lcd.rw) {
		lcd.t_ctl = now;
		return;
	}
	if (idx != lcd.e) return;
	if (l) {                                         /* E rising */
		lcd.e_hi = 1; lcd.t_rise = now;
		lcd.rs_l = lvl[lcd.rs]; lcd.rw_l = lcd.rw >= 0 ? lvl[lcd.rw] : 0;
		if (now - lcd.t_ctl < ns_to_cyc(140) && lcd.t_ctl)
			warn("lcd-tas", "LCD timing: RS/RW changed only %.0f ns before E rise (need >= 140 ns, e.g. 3 nops @ 20 MHz)", cyc_to_ns(now - lcd.t_ctl));
		if (lcd.t_prev_rise && now - lcd.t_prev_rise < ns_to_cyc(1000))
			warn("lcd-tcyc", "LCD timing: E cycle time %.0f ns (need >= 1000 ns)", cyc_to_ns(now - lcd.t_prev_rise));
		lcd.t_prev_rise = now;
		if (lcd.rw_l && lcd.powered) {   /* read access: BF is 1 during the internal reset after power-up */
			uint8_t full = lcd.rs_l ? (lcd.is_cg ? lcd.cg[lcd.addr & 63] : lcd.dd[lcd.addr & 127])
			                        : (uint8_t)((lcd_busy() ? 0x80 : 0) | (lcd.addr & 0x7f));
			lcd.read_val = (lcd.iface8 || lcd.rph == 0) ? (full >> 4) : (full & 0x0f);
			lcd.drive_gen++;
			avr_cycle_timer_register(avr, ns_to_cyc(320), lcd_drive_cb, (void *)(uintptr_t)lcd.drive_gen);
		}
	} else {                                         /* E falling */
		if (!lcd.e_hi) return;
		lcd.e_hi = 0;
		if (now - lcd.t_rise < ns_to_cyc(450))
			warn("lcd-pw", "LCD timing: E high only %.0f ns (need >= 450 ns, e.g. 9 nops @ 20 MHz)", cyc_to_ns(now - lcd.t_rise));
		if (lcd_dbg && !lcd.rw_l) fprintf(stderr, "  E-fall write: DDRB=%02X PORTB=%02X PINB=%02X lvl D4..D7=%d%d%d%d\n", reg_ddr(1), reg_port(1), avr->data[0x23], lvl[lcd.d[0]], lvl[lcd.d[1]], lvl[lcd.d[2]], lvl[lcd.d[3]]);
		if (lcd.rw_l) {
			lcd_release_data();
			if (!lcd.iface8) {
				if (lcd.rph == 1 && lcd.rs_l && lcd.powered) addr_step(lcd.inc ? 1 : -1);   /* data read completed */
				lcd.rph ^= 1; lcd.ph = 0;
			}
		} else {
			uint8_t nib = 0;
			for (int i = 0; i < 4; i++) if (lcd.d[i] >= 0 && lvl[lcd.d[i]]) nib |= 1 << i;
			lcd_nibble_in(lcd.rs_l, nib);
		}
	}
}
static int lcd_json(char *buf, size_t n) {
	int o = snprintf(buf, n, "{\"t\":\"lcd\",\"on\":%d,\"pw\":%d,\"disp\":%d,\"cur\":%d,\"blink\":%d,\"two\":%d,\"addr\":%d,\"cgaddr\":%d,\"rows\":[",
	                 lcd.on, lcd.powered && avr->cycle >= lcd.ready, lcd.disp_on, lcd.cur_on, lcd.blink, lcd.two_lines, lcd.is_cg ? -1 : lcd.addr, lcd.is_cg);
	for (int r = 0; r < 2; r++) {
		o += snprintf(buf + o, n - o, "%s[", r ? "," : "");
		for (int c = 0; c < 16; c++) {
			int base = lcd.two_lines ? (r ? 0x40 : 0x00) : (r ? 16 : 0);
			int mod = lcd.two_lines ? 40 : 80;
			int pos = ((c + lcd.dshift) % mod + mod) % mod;
			int a = lcd.two_lines ? base + pos : (pos + base) % 80;
			o += snprintf(buf + o, n - o, "%s%d", c ? "," : "", lcd.dd[a & 127]);
		}
		o += snprintf(buf + o, n - o, "]");
	}
	o += snprintf(buf + o, n - o, "],\"cg\":[");
	for (int i = 0; i < 64; i++) o += snprintf(buf + o, n - o, "%s%d", i ? "," : "", lcd.cg[i]);
	o += snprintf(buf + o, n - o, "]}");
	return o;
}

/* ------------------------------------------------------------- pin notify */
static void pin_notify(avr_irq_t *irq, uint32_t value, void *param) {
	int idx = (int)(intptr_t)param, l = (value & 0xff) ? 1 : 0;
	uint64_t now = avr->cycle;
	if (l == lvl[idx] && now > 0) return;
	if (lvl[idx]) hi_acc[idx] += now - last_chg[idx];
	last_chg[idx] = now; lvl[idx] = l;
	if (nedges < MAXEDGES) { edges[nedges].c = now; edges[nedges].pin = idx; edges[nedges].l = l; nedges++; }
	else dropped++;
	lcd_edge(idx, l);
}
static void port_notify(avr_irq_t *irq, uint32_t value, void *param) { apply_inputs((int)(intptr_t)param); }

/* ----------------------------------------------- scheduled input changes */
struct sched { int idx, l; };
static avr_cycle_count_t sched_cb(avr_t *a, avr_cycle_count_t when, void *param) {
	struct sched *s = param;
	if (!owned[s->idx]) { ext[s->idx] = s->l; apply_inputs(s->idx / 8); }
	free(s); return 0;
}
static void schedule(double us, int idx, int l) {
	struct sched *s = malloc(sizeof *s); s->idx = idx; s->l = l;
	uint64_t c = (uint64_t)(us * F / 1e6);
	if (c == 0) c = 1;
	avr_cycle_timer_register(avr, c, sched_cb, s);
}
static uint64_t pulse_half[NPINS];
static avr_cycle_count_t pulse_cb(avr_t *a, avr_cycle_count_t when, void *param) {
	int idx = (int)(intptr_t)param;
	if (!pulse_half[idx]) return 0;
	ext[idx] = ext[idx] == 1 ? 0 : 1; apply_inputs(idx / 8);
	return when + pulse_half[idx];
}
static void set_pulse(int idx, double hz) {
	int was = pulse_half[idx] != 0;
	pulse_half[idx] = hz > 0.01 ? (uint64_t)(F / (2.0 * hz)) : 0;
	if (pulse_half[idx] == 0) { avr_cycle_timer_cancel(avr, pulse_cb, (void *)(intptr_t)idx); return; }
	if (!was) avr_cycle_timer_register(avr, pulse_half[idx], pulse_cb, (void *)(intptr_t)idx);
}

/* ------------------------------------------------------------- run control */
static int running = 1, finished = 0, bp_skip = 0;
static double speed = 1.0;
static uint64_t base_wall, base_cyc;
static uint32_t bps[MAXBP]; static int nbp;
static const char *state_name(void) {
	if (finished) return avr->state == cpu_Crashed ? "crashed" : "done";
	if (!running) return "paused";
	return avr->state == cpu_Sleeping ? "sleep" : "run";
}
static void rebase(void) { base_wall = wall_ns(); base_cyc = avr->cycle; }
static int is_bp(uint32_t pc) { for (int i = 0; i < nbp; i++) if (bps[i] == pc) return 1; return 0; }

static void sleep_noop(avr_t *a, avr_cycle_count_t howlong) {}
static void logger(avr_t *a, const int level, const char *fmt, va_list ap) {
	if (level > LOG_WARNING) return;
	char m[400]; vsnprintf(m, sizeof m, fmt, ap);
	size_t n = strlen(m); while (n && (m[n - 1] == '\n' || m[n - 1] == '\r')) m[--n] = 0;
	if (avr) warn("simavr", "%s", m);
}

/* run up to target cycles; returns 1 if stopped by breakpoint */
static int run_until(uint64_t target, long max_instr) {
	long ni = 0;
	while (avr->cycle < target) {
		if (avr->state == cpu_Running && nbp && !bp_skip && is_bp(avr->pc)) { running = 0; return 1; }
		bp_skip = 0;
		int st = avr->state;
		avr_run(avr);
		/* simavr quits on "rjmp .-2 with interrupts off" (while(1);). On real hardware the peripherals keep running
		 * (timers, PWM), so just keep executing the loop. A real sleep with interrupts off still halts. */
		if (avr->state == cpu_Done && (avr->flash[avr->pc] | (avr->flash[avr->pc + 1] << 8)) == 0xCFFF) avr->state = cpu_Running;
		if (avr->state == cpu_Done || avr->state == cpu_Crashed || avr->state == cpu_Stopped) { finished = 1; running = 0; return 0; }
		if (st == cpu_Running && max_instr > 0 && ++ni >= max_instr) return 0;
	}
	return 0;
}

/* ------------------------------------------------------------- reporting */
static uint8_t snapshot[0x200];
static void take_snapshot(void) {
	memcpy(snapshot, avr->data, 0x200);
	static const int tc[] = { 0x46, 0x84, 0xB2, 0x94 };       /* TCNT0/1/2/3 low: refresh via io read hook */
	for (int i = 0; i < 4; i++) if (avr->io[tc[i]].r.c) { avr->io[tc[i]].r.c(avr, tc[i], avr->io[tc[i]].r.param); snapshot[tc[i]] = avr->data[tc[i]]; snapshot[tc[i] + 1] = avr->data[tc[i] + 1]; }
	uint8_t s = 0; for (int i = 0; i < 8; i++) s |= (avr->sreg[i] & 1) << i;
	snapshot[0x5F] = s;
}
static void emit_regs(void) {
	take_snapshot();
	char *o = obuf; size_t n = sizeof obuf;
	int k = snprintf(o, n, "{\"t\":\"regs\",\"pc\":%u,\"cyc\":%llu,\"gpr\":\"", avr->pc, (unsigned long long)avr->cycle);
	for (int i = 0; i < 32; i++) k += snprintf(o + k, n - k, "%02x", snapshot[i]);
	k += snprintf(o + k, n - k, "\",\"io\":\"");
	for (int i = 0x20; i < 0x200; i++) k += snprintf(o + k, n - k, "%02x", snapshot[i]);
	k += snprintf(o + k, n - k, "\"}");
	emit(o);
}
static void emit_batch(int with_regs) {
	char *o = obuf; size_t n = sizeof obuf; uint64_t now = avr->cycle;
	int k = snprintf(o, n, "{\"t\":\"b\",\"cyc\":%llu,\"pc\":%u,\"st\":\"%s\",\"ports\":[", (unsigned long long)now, avr->pc, state_name());
	for (int p = 0; p < 4; p++)
		k += snprintf(o + k, n - k, "%s%u,%u,%u", p ? "," : "", reg_ddr(p), reg_port(p), avr->data[0x20 + 3 * p]);
	k += snprintf(o + k, n - k, "],\"duty\":[");
	uint64_t win = now > win_start ? now - win_start : 1;
	for (int i = 0; i < NPINS; i++) {
		uint64_t h = hi_acc[i] + (lvl[i] ? now - last_chg[i] : 0);
		int d = (int)(h * 255 / win); if (d > 255) d = 255;
		k += snprintf(o + k, n - k, "%s%d", i ? "," : "", d);
		hi_acc[i] = 0; last_chg[i] = now;
	}
	win_start = now;
	k += snprintf(o + k, n - k, "],\"ed\":[");
	for (int i = 0; i < nedges && k < (int)n - 64; i++)
		k += snprintf(o + k, n - k, "%s[%llu,%d,%d]", i ? "," : "", (unsigned long long)edges[i].c, edges[i].pin, edges[i].l);
	k += snprintf(o + k, n - k, "],\"drop\":%d}", dropped);
	nedges = 0; dropped = 0;
	emit(o);
	if (lcd.on && lcd.dirty) { lcd_json(o, n); emit(o); lcd.dirty = 0; }
	if (with_regs) emit_regs();
}

/* ---------------------------------------------------------------- commands */
static void do_reset(void) {
	avr_reset(avr);
	finished = 0; nedges = 0; win_start = avr->cycle;
	for (int i = 0; i < NPINS; i++) { hi_acc[i] = 0; last_chg[i] = 0; }
	apply_all(); rebase();
}
static void handle(char *line) {
	char a[16], b[16]; unsigned u1, u2; double d1; int i1, i2;
	char *s = line;
	if (!strncmp(s, "ext ", 4)) {                 /* ext B 3 1|0|z */
		char port, v; int bit;
		if (sscanf(s + 4, "%c %d %c", &port, &bit, &v) == 3 && port >= 'A' && port <= 'D' && bit >= 0 && bit < 8) {
			int idx = (port - 'A') * 8 + bit;
			if (!owned[idx]) { ext[idx] = v == 'z' ? -1 : (v == '1'); apply_inputs(idx / 8); }
		}
	} else if (!strncmp(s, "seq ", 4)) {          /* seq <us> <pin> <lvl> ... (relative to now) */
		char *p = s + 4; double us; char pn[8]; int l, n;
		while (sscanf(p, "%lf %7s %d%n", &us, pn, &l, &n) == 3) { int idx = pin_index(pn); if (idx >= 0) schedule(us, idx, l < 0 ? -1 : l); p += n; }
	} else if (sscanf(s, "pulse %7s %lf", a, &d1) == 2) { int idx = pin_index(a); if (idx >= 0) set_pulse(idx, d1); }
	else if (!strcmp(s, "run")) { if (!finished) { running = 1; bp_skip = 1; rebase(); } }
	else if (!strcmp(s, "pause")) { running = 0; emit_batch(1); }
	else if (sscanf(s, "step %d", &i1) == 1 || !strcmp(s, "step")) {
		if (!strcmp(s, "step")) i1 = 1;
		running = 0; bp_skip = 1; run_until(avr->cycle + (uint64_t)F * 2, i1 > 0 ? i1 : 1); emit_batch(1);
	} else if (sscanf(s, "speed %lf", &d1) == 1) { speed = d1; rebase(); }
	else if (!strcmp(s, "reset")) { do_reset(); emit_batch(1); }
	else if (sscanf(s, "bp %x", &u1) == 1) { if (nbp < MAXBP && !is_bp(u1)) bps[nbp++] = u1; }
	else if (!strcmp(s, "bpclear")) nbp = 0;
	else if (sscanf(s, "mem %x %u", &u1, &u2) == 2) {
		if (u2 > 0x4000) u2 = 0x4000;
		if (u1 + u2 > (unsigned)avr->ramend + 1) u2 = u1 > avr->ramend ? 0 : avr->ramend + 1 - u1;
		int k = snprintf(obuf, sizeof obuf, "{\"t\":\"mem\",\"a\":%u,\"d\":\"", u1);
		for (unsigned i = 0; i < u2; i++) k += snprintf(obuf + k, sizeof obuf - k, "%02x", avr->data[u1 + i]);
		snprintf(obuf + k, sizeof obuf - k, "\"}"); emit(obuf);
	} else if (!strncmp(s, "lcd ", 4)) {          /* lcd RS RW E VDC D4 D5 D6 D7  ('-' = none / tied to Vcc) */
		char t[8][8] = {{0}};
		if (sscanf(s + 4, "%7s %7s %7s %7s %7s %7s %7s %7s", t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7]) == 8) {
			memset(owned, 0, sizeof owned);
			lcd.rs = pin_index(t[0]); lcd.rw = pin_index(t[1]); lcd.e = pin_index(t[2]); lcd.vdc = pin_index(t[3]);
			for (int i = 0; i < 4; i++) { lcd.d[i] = pin_index(t[4 + i]); if (lcd.d[i] >= 0) owned[lcd.d[i]] = 1; }
			lcd.on = lcd.rs >= 0 && lcd.e >= 0 && lcd.e != lcd.rs;
			/* rw < 0: RW tied to GND, the display is never read */
			lcd_reset_state();
			if (lcd.vdc < 0) { lcd.powered = 1; lcd.ready = avr->cycle + ns_to_cyc(15e6); lcd.busy_until = lcd.ready; }
			else lcd.powered = lvl[lcd.vdc];
			lcd.dirty = 1;
		}
	} else if (!strcmp(s, "lcdoff")) { lcd.on = 0; memset(owned, 0, sizeof owned); lcd.dirty = 1; emit("{\"t\":\"lcd\",\"on\":0}"); }
	else if (!strcmp(s, "quit")) exit(0);
	(void)b; (void)i2;
}

/* -------------------------------------------------------------------- main */
int main(int argc, char **argv) {
	if (argc < 2) { fprintf(stderr, "usage: simhost firmware.elf [freq_hz] [--paused]\n"); return 2; }
	signal(SIGPIPE, SIG_IGN); lcd_dbg = getenv("LCD_DEBUG") != NULL;
	for (int i = 2; i < argc; i++) { if (!strcmp(argv[i], "--paused")) running = 0; else F = (uint32_t)atoi(argv[i]); }
	avr_global_logger_set(logger);
	elf_firmware_t f; memset(&f, 0, sizeof f);
	if (elf_read_firmware(argv[1], &f) != 0) { printf("{\"t\":\"fatal\",\"msg\":\"cannot read ELF\"}\n"); return 1; }
	avr = avr_make_mcu_by_name("atmega1284p");
	if (!avr) { printf("{\"t\":\"fatal\",\"msg\":\"no atmega1284p core in this simavr build\"}\n"); return 1; }
	avr_init(avr);
	f.frequency = F;
	avr_load_firmware(avr, &f);
	avr->frequency = F; avr->log = LOG_WARNING; avr->sleep = sleep_noop;
	avr->options.no_pullups = 1;                     /* pull-ups are resolved by apply_inputs() */
	memset(ext, -1, sizeof ext);
	for (int p = 0; p < 4; p++) {
		for (int b = 0; b < 8; b++) {
			int idx = p * 8 + b;
			pin_irq[idx] = avr_io_getirq(avr, AVR_IOCTL_IOPORT_GETIRQ('A' + p), IOPORT_IRQ_PIN0 + b);
			avr_irq_register_notify(pin_irq[idx], pin_notify, (void *)(intptr_t)idx);
		}
		avr_irq_register_notify(avr_io_getirq(avr, AVR_IOCTL_IOPORT_GETIRQ('A' + p), IOPORT_IRQ_DIRECTION_ALL), port_notify, (void *)(intptr_t)p);
		avr_irq_register_notify(avr_io_getirq(avr, AVR_IOCTL_IOPORT_GETIRQ('A' + p), IOPORT_IRQ_REG_PORT), port_notify, (void *)(intptr_t)p);
	}
	apply_all(); rebase();
	char hello[256];
	snprintf(hello, sizeof hello, "{\"t\":\"hello\",\"mcu\":\"atmega1284p\",\"f\":%u,\"flash\":%u,\"ramend\":%u}", F, (unsigned)avr->flashend + 1, (unsigned)avr->ramend);
	emit(hello);

	char inbuf[8192]; size_t inlen = 0;
	uint64_t last_batch = wall_ns(), last_regs = last_batch;
	for (;;) {
		struct pollfd pfd = { 0, POLLIN, 0 };
		int timeout = (running && !finished) ? 0 : 20;
		if (poll(&pfd, 1, timeout) > 0) {
			ssize_t r = read(0, inbuf + inlen, sizeof inbuf - inlen - 1);
			if (r <= 0) return 0;
			inlen += r; inbuf[inlen] = 0;
			char *nl;
			while ((nl = strchr(inbuf, '\n'))) {
				*nl = 0; handle(inbuf);
				memmove(inbuf, nl + 1, inlen - (nl + 1 - inbuf) + 1);
				inlen -= (nl + 1 - inbuf);
			}
		}
		int was_running = running;
		uint64_t now = wall_ns();
		if (running && !finished) {
			uint64_t target;
			if (speed > 0) {
				target = base_cyc + (uint64_t)((double)(now - base_wall) * F * speed / 1e9);
				if (target > avr->cycle + F / 10) { rebase(); target = avr->cycle + F / 10; }   /* no catch-up bursts */
			} else target = avr->cycle + F / 100;
			int hit = run_until(target, 0);
			if (hit) emit_batch(1);
			if (speed > 0 && avr->cycle >= target && running) { struct timespec ts = { 0, 300000 }; nanosleep(&ts, 0); }
		}
		if (was_running && !running && finished) {
			emit_batch(1);
			emit(avr->state == cpu_Crashed ? "{\"t\":\"end\",\"why\":\"crashed\"}"
			     : "{\"t\":\"end\",\"why\":\"CPU stopped: sleeping or looping with interrupts disabled (e.g. while(1); after cli)\"}");
		}
		now = wall_ns();
		if (now - last_batch >= 16000000ull && (running || !finished)) {
			int regs = (now - last_regs >= 100000000ull);
			if (regs) last_regs = now;
			if (running || nedges || lcd.dirty) emit_batch(regs && running);
			last_batch = now;
		}
	}
}
