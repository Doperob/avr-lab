#!/usr/bin/env python3
# Minimal pseudo-terminal helper for the AVR Lab terminal (works on macOS, Linux and WSL, no native Node modules).
#   usage: ptyhelper.py COLS ROWS SHELL      stdin/stdout = terminal data, fd 3 = control channel ("COLS ROWS\n" = resize)
import os, pty, sys, select, fcntl, termios, struct, signal

cols, rows, shell = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
pid, fd = pty.fork()
if pid == 0:
    os.environ['TERM'] = 'xterm-256color'
    try: os.execvp(shell, [shell, '-i'])
    except OSError: os.execvp('/bin/sh', ['/bin/sh', '-i'])

def setsize(c, r):
    try: fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
    except OSError: pass

setsize(cols, rows)
ctl = b''
try:
    while True:
        try: readable, _, _ = select.select([0, fd, 3], [], [])
        except InterruptedError: continue
        if fd in readable:
            try: data = os.read(fd, 65536)
            except OSError: break
            if not data: break
            os.write(1, data)
        if 0 in readable:
            data = os.read(0, 65536)
            if not data: break
            os.write(fd, data)
        if 3 in readable:
            data = os.read(3, 4096)
            if data:
                ctl += data
                while b'\n' in ctl:
                    line, ctl = ctl.split(b'\n', 1)
                    try: c, r = line.split(); setsize(int(c), int(r))
                    except ValueError: pass
finally:
    try: os.kill(pid, signal.SIGHUP)
    except OSError: pass
    try: os.waitpid(pid, 0)
    except OSError: pass
