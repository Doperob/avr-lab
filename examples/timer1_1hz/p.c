// Timer1 overflow interrupt with prescaler 1024: 20 MHz / 1024 / 65536 = 0.298 Hz.
// Preload TCNT1 so that one overflow takes exactly one second.
#include <avr/io.h>
#include <avr/interrupt.h>

ISR(TIMER1_OVF_vect)
{
    TCNT1 = 65536 - 19531;       // 19531 * 1024 / 20 MHz = 0.99999 s
    PORTD ^= (1 << PD0);
}

int main(void)
{
    DDRD |= (1 << PD0);
    TCNT1 = 65536 - 19531;
    TCCR1B = (1 << CS12) | (1 << CS10);    // clk/1024
    TIMSK1 |= (1 << TOIE1);
    sei();
    while (1) { }
}
