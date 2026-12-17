// Rotary encoder: A on PD2/INT0, B on PD1. On a falling edge of A the level of B
// gives the direction. The LED shows the direction of the last step.
#include <avr/io.h>
#include <avr/interrupt.h>

volatile signed char position = 0;

ISR(INT0_vect)
{
    if (PIND & (1 << PD1)) position++; else position--;
    if (position > 0) PORTD &= ~(1 << PD0); else PORTD |= (1 << PD0);
}

int main(void)
{
    DDRD |= (1 << PD0);
    PORTD |= (1 << PD0);
    EICRA |= (1 << ISC01);       // INT0 falling edge
    EIMSK |= (1 << INT0);
    sei();
    while (1) { }
}
