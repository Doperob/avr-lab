// LED at PD0 (active low: Vcc - 330R - LED - PD0). Blinks with a busy-wait delay.
#include <avr/io.h>
#include <util/delay.h>

int main(void)
{
    DDRD |= (1 << PD0);          // PD0 output
    while (1) {
        PORTD ^= (1 << PD0);     // toggle
        _delay_ms(500);
    }
}
