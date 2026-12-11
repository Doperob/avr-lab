// Generic HD44780 4-bit demo. Wiring as in the course script:
// PB0=RS PB1=RW PB2=E PB3=VDC (display supply) PB4..PB7=D4..D7.
#include <avr/io.h>
#include <util/delay.h>

#define RS  (1 << PB0)
#define RW  (1 << PB1)
#define E   (1 << PB2)
#define VDC (1 << PB3)
#define NOP3()  asm volatile("nop\nnop\nnop")
#define NOP10() asm volatile("nop\nnop\nnop\nnop\nnop\nnop\nnop\nnop\nnop\nnop")

static void put_nibble(unsigned char rs, unsigned char n)
{
    PORTB = VDC | (rs ? RS : 0) | (n << 4);   // RW = 0
    NOP3();
    PORTB |= E;  NOP10();
    PORTB &= ~E; NOP10();
}

static unsigned char get_nibble(unsigned char rs)
{
    PORTB = VDC | RW | (rs ? RS : 0);
    NOP3();
    PORTB |= E;  NOP10();
    unsigned char v = PINB >> 4;
    PORTB &= ~E; NOP10();
    return v;
}

static void wait_ready(void)
{
    DDRB &= 0x0F;                              // D4..D7 inputs
    unsigned char hi;
    do { hi = get_nibble(0); get_nibble(0); } while (hi & 0x8);
    DDRB |= 0xF0;
}

static void write(unsigned char rs, unsigned char v)
{
    put_nibble(rs, v >> 4);
    put_nibble(rs, v & 0x0F);
    wait_ready();
}

int main(void)
{
    DDRB = 0xFF;
    PORTB = 0;
    _delay_ms(20);
    PORTB = VDC;                               // power the display
    _delay_ms(20);
    put_nibble(0, 3); _delay_ms(5);            // 8-bit mode, three times
    put_nibble(0, 3); _delay_us(150);
    put_nibble(0, 3); _delay_us(150);
    put_nibble(0, 2); _delay_us(150);          // -> 4-bit mode
    wait_ready();
    write(0, 0x28);                            // 4 bit, 2 lines
    write(0, 0x0C);                            // display on
    write(0, 0x01);                            // clear
    write(0, 0x06);                            // entry mode
    const char *s = "Hello world!";
    while (*s) write(1, *s++);
    write(0, 0xC0);                            // line 2
    for (char c = '0'; c <= '9'; c++) write(1, c);
    for (char c = 'A'; c <= 'F'; c++) write(1, c);
    while (1);
}
