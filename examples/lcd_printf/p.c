// printf() to the display via avr-libc stdio, plus a running counter.
#include <avr/io.h>
#include <stdio.h>
#include <util/delay.h>

#define RS  (1 << PB0)
#define RW  (1 << PB1)
#define E   (1 << PB2)
#define VDC (1 << PB3)
#define NOPS() asm volatile("nop\nnop\nnop\nnop\nnop\nnop\nnop\nnop\nnop\nnop")

static void nib(unsigned char rs, unsigned char n)
{
    PORTB = VDC | (rs ? RS : 0) | (n << 4);
    NOPS(); PORTB |= E; NOPS(); PORTB &= ~E; NOPS();
}
static void wr(unsigned char rs, unsigned char v) { nib(rs, v >> 4); nib(rs, v & 15); _delay_us(60); }
static void cmd(unsigned char c) { wr(0, c); if (c < 4) _delay_ms(2); }

static int lcd_putc(char c, FILE *f)
{
    if (c == '\n') cmd(0xC0); else wr(1, c);
    return 0;
}
static FILE lcd_out = FDEV_SETUP_STREAM(lcd_putc, NULL, _FDEV_SETUP_WRITE);

int main(void)
{
    DDRB = 0xFF; PORTB = 0; _delay_ms(20);
    PORTB = VDC; _delay_ms(30);
    nib(0, 3); _delay_ms(5); nib(0, 3); _delay_ms(1); nib(0, 3); _delay_ms(1); nib(0, 2); _delay_ms(1);
    cmd(0x28); cmd(0x0C); cmd(0x01); cmd(0x06);
    stdout = &lcd_out;
    unsigned int n = 0;
    while (1) {
        cmd(0x80);
        printf("count=%5u\n", n);
        printf("x/7 = %d.%02d", n / 7, (n * 100 / 7) % 100);
        n++;
        _delay_ms(100);
    }
}
