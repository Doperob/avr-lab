// Servo on OC1A (PD5): Timer1 fast PWM mode 14 (TOP = ICR1), 50 Hz.
// Turn the encoder (INT0 on PD2, B on PD1) to move the servo between 1 ms and 2 ms.
#include <avr/io.h>
#include <avr/interrupt.h>

#define TOP  49999                  // 20 MHz / 8 / 50 Hz - 1
#define MIN_ 2500                   // 1.0 ms
#define MAX_ 5000                   // 2.0 ms
#define STEP 100

ISR(INT0_vect)
{
    unsigned int v = OCR1A;
    if (PIND & (1 << PD1)) { if (v + STEP <= MAX_) v += STEP; }
    else                   { if (v >= MIN_ + STEP) v -= STEP; }
    OCR1A = v;
}

int main(void)
{
    DDRD |= (1 << PD5);
    ICR1 = TOP;
    OCR1A = 3750;                   // centre, 1.5 ms
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);   // prescaler 8
    EICRA |= (1 << ISC01);
    EIMSK |= (1 << INT0);
    sei();
    while (1) { }
}
