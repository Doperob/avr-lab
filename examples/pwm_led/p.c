// Timer1 fast PWM 8 bit on OC1A (PD5): fades a LED connected to PD5 (breadboard "PWM-LED").
#include <avr/io.h>
#include <util/delay.h>

int main(void)
{
    DDRD |= (1 << PD5);
    TCCR1A = (1 << COM1A1) | (1 << WGM10);                 // fast PWM 8 bit
    TCCR1B = (1 << WGM12) | (1 << CS11);                   // prescaler 8
    unsigned char d = 0; signed char s = 1;
    while (1) {
        OCR1A = d;
        d += s;
        if (d == 255 || d == 0) s = -s;
        _delay_ms(4);
    }
}
