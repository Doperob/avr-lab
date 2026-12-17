// Polling: LED (PD0, active low) is on while the button at PD3 is pressed.
// The board has an external 10k pull-up (R1) on PD3, pressed = low.
#include <avr/io.h>

int main(void)
{
    DDRD |= (1 << PD0);
    DDRD &= ~(1 << PD3);
    while (1) {
        if (!(PIND & (1 << PD3))) PORTD &= ~(1 << PD0);   // pressed -> LED on
        else                      PORTD |=  (1 << PD0);
    }
}
