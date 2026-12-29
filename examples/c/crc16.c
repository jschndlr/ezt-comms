/* Modbus CRC-16, plus a check against a message from the CSZ manual.
 *
 *     gcc crc16.c -o crc16 && ./crc16
 */
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

uint16_t crc16(const uint8_t *data, size_t length)
{
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < length; i++) {
        crc ^= data[i];
        for (int bit = 0; bit < 8; bit++)
            crc = (crc & 1) ? (uint16_t)((crc >> 1) ^ 0xA001) : (uint16_t)(crc >> 1);
    }
    return crc;
}

int main(void)
{
    /* Read register 61 (loop 1 process value) from controller 1. */
    uint8_t message[8] = {0x01, 0x03, 0x00, 0x3D, 0x00, 0x01};
    uint16_t crc = crc16(message, 6);

    message[6] = crc & 0xFF; /* low byte goes first */
    message[7] = crc >> 8;

    for (int i = 0; i < 8; i++)
        printf("%02X ", message[i]);
    printf("\nExpected: 01 03 00 3D 00 01 15 C6\n");
    return message[6] == 0x15 && message[7] == 0xC6 ? 0 : 1;
}
