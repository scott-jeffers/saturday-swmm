import sys, os, re, zipfile, io
ALPHA = b'!"#$%&\'()*+,-012345689@ABCDEFGHIJKLMNPQRSTUVXYZ[`abcdefhijklmpqr'
def binhex_decode(text):
    i = text.find('(This file must be converted with BinHex')
    if i >= 0: text = text[i:]
    s = text.index(':') if i >= 0 else text.index(':')
    body = text[s+1:]
    e = body.index(':')
    body = re.sub(r'\s', '', body[:e])
    bits = 0; n = 0; out = bytearray()
    for ch in body.encode():
        bits = (bits << 6) | ALPHA.index(ch); n += 6
        if n >= 8:
            n -= 8; out.append((bits >> n) & 0xFF)
    # RLE 0x90
    res = bytearray(); k = 0
    while k < len(out):
        b = out[k]
        if b == 0x90 and k+1 < len(out):
            c = out[k+1]; k += 2
            if c == 0: res.append(0x90)
            else: res.extend([res[-1]] * (c-1))
            continue
        res.append(b); k += 1
    nl = res[0]; name = res[1:1+nl].decode('latin1'); p = 1+nl+1+4+4+2
    dlen = int.from_bytes(res[p:p+4], 'big'); p += 8 + 2
    return name, bytes(res[p:p+dlen])
src, dst = sys.argv[1], sys.argv[2]
raw = open(src, 'rb').read()
name = os.path.basename(src)
if raw[:2] == b'PK':
    z = zipfile.ZipFile(io.BytesIO(raw)); inner = z.namelist()[0]; data = z.read(inner); how = f'unzipped {inner}'
elif b'BinHex' in raw[:5000] or raw[:2] == b':#':
    t = raw.decode('latin1')
    if not t.lstrip().startswith('(This') and not 'BinHex' in t[:5000]: t = '(This file must be converted with BinHex 4.0)\n' + t
    inner, data = binhex_decode(t); how = f'BinHex decoded {inner}'
elif b'\0' not in raw:
    data = raw; how = 'already plain text'
else:
    # Bit 0x20 was knocked off some bytes (space->NUL, '-'->CR, digits->controls). Keep real CRLF line ends only.
    out = bytearray(); n = len(raw)
    for i, b in enumerate(raw):
        crlf = (b == 13 and i+1 < n and raw[i+1] == 10) or (b == 10 and i > 0 and raw[i-1] == 13)
        out.append(b if crlf or b >= 0x20 else b | 0x20)
    data = bytes(out); how = 'restored bytes that had lost their 0x20 bit'
open(dst, 'wb').write(data)
print(f'{name}: {how}, {len(data)} bytes, starts {data[:12]!r}')
