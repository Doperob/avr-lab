// External interrupt INT1 (PD3): every falling edge toggles the LED.
// Try the "contact bounce" option of the button to see why debouncing matters.
#include <avr/io.h>
#include <avr/interrupt.h>

ISR(INT1_vect)
{
    PORTD ^= (1 << PD0);
}

int main(void)
{
    DDRD |= (1 << PD0);
    PORTD |= (1 << PD0);
    EICRA |= (1 << ISC11);       // falling edge
    EICRA &= ~(1 << ISC10);
    EIMSK |= (1 << INT1);
    sei();
    while (1) { }
}
