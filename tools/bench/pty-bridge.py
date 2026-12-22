#!/usr/bin/env python3
"""A pty around `sh -c 'stty cols 500 rows 60; exec "$@"' sh <program> <args>` for the latency bench (Linux and macOS).

stdin goes to the pty unchanged. stdout gets one line per event: `spawn <ms>`, `first <ms>` (first output byte of the program) and
`frame <ms>` (the prompt mark is on screen), all in epoch milliseconds. When stdin ends the program gets SIGHUP.
"""
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time

MARK = re.compile(rb'\xe2\x9d\xaf|> ')


def now():
    return int(time.time() * 1000)


def say(text):
    sys.stdout.write(text + '\n')
    sys.stdout.flush()


def main():
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp('/bin/sh', ['sh', '-c', 'stty cols 500 rows 60 2>/dev/null; exec "$@"', 'sh'] + sys.argv[1:])
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 30, 80, 0, 0))
    say('spawn %d' % now())
    first = frame = False
    buf = b''
    stdin = sys.stdin.fileno()
    open_in = True
    while True:
        readers = [fd] + ([stdin] if open_in else [])
        ready = select.select(readers, [], [], 0.2)[0]
        if fd in ready:
            try:
                data = os.read(fd, 65536)
            except OSError:
                break
            if not data:
                break
            if not first:
                first = True
                say('first %d' % now())
            if not frame:
                buf += data
                if MARK.search(buf):
                    frame = True
                    say('frame %d' % now())
        if open_in and stdin in ready:
            data = os.read(stdin, 65536)
            if not data:
                open_in = False
                os.kill(pid, signal.SIGHUP)
            else:
                os.write(fd, data)
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass


main()
