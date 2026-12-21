"""Generate a private, synthetic tracker snapshot for the restart benchmark."""
import struct
import sys
import time

now = int(time.time() * 1000)
users = [('%036d' % n).encode() for n in range(45_311)]
record = struct.Struct('<I16xI16xH36sB4sHQQBQQB')
with open(sys.argv[1], 'xb') as f:
    f.write(b'TRKSNAP' + struct.pack('<BQQ', 1, now, 1_200_000))
    for i in range(1_200_000):
        f.write(record.pack(i % 34_787, i, 36, users[i % len(users)], 4,
                            bytes([10, 1, 1, 1]), 6881, 0, 0, 1, 0, now, 1))
