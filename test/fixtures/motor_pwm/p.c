// Motor via L293D: direction PC0=1/PC1=0, speed = Timer2 fast PWM on OC2A (PD7), like 15_Motor.
#include <avr/io.h>
int main(void)
{
    DDRC |= (1 << PC0) | (1 << PC1);
    PORTC = (PORTC & ~3) | 1;
    DDRD |= (1 << PD7);
    TCCR2A = (1 << COM2A1) | (1 << WGM21) | (1 << WGM20);   // fast PWM, clear OC2A on match
    OCR2A = 200;
    TCCR2B = (1 << CS22);                                   // clk/64
    while (1) { }
}
