"""配布用の zip と拡張のアイコンを作る。

  python tools/make_zip.py                         # 見本の設定のまま dist/contact-bridge-chrome.zip
  python tools/make_zip.py contact@example.test  # 表示するアドレスを差し替えた zip

zip には manifest.json / config.js / content.js / content.css / icons/ だけを入れる。
"""
import io, os, re, struct, sys, zlib, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = ['manifest.json', 'config.js', 'content.js', 'content.css']


def png(size, rgb=(0x18, 0x80, 0x38)):
    """緑の丸に白い紙飛行機風の三角を描いた PNG(外部ライブラリなし)"""
    rows = []
    c = (size - 1) / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            dx, dy = x - c, y - c
            inside = dx * dx + dy * dy <= (size / 2) ** 2
            # 三角形: 左端 (0.25, 0.3)-(0.25, 0.7)-(0.78, 0.5)
            u, v = x / size, y / size
            tri = u >= 0.25 and u <= 0.78 and abs(v - 0.5) <= 0.2 * (0.78 - u) / 0.53
            if not inside:
                row += bytes([0, 0, 0, 0])
            elif tri:
                row += bytes([255, 255, 255, 255])
            else:
                row += bytes([rgb[0], rgb[1], rgb[2], 255])
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def main():
    address = sys.argv[1] if len(sys.argv) > 1 else None
    if address and not re.fullmatch(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', address):
        sys.exit('アドレスの形式が違います: ' + address)
    os.makedirs(os.path.join(ROOT, 'icons'), exist_ok=True)
    for n in (16, 48, 128):
        with open(os.path.join(ROOT, 'icons', f'{n}.png'), 'wb') as f:
            f.write(png(n))
    os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
    out = os.path.join(ROOT, 'dist', 'contact-bridge-chrome.zip')
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in FILES:
            data = io.open(os.path.join(ROOT, name), encoding='utf-8').read()
            if name == 'config.js' and address:
                data, n = re.subn(r"address: '[^']*'", "address: '" + address + "'", data)
                assert n == 1
            z.writestr('contact-bridge-chrome/' + name, data.encode('utf-8'))
        for n in (16, 48, 128):
            z.write(os.path.join(ROOT, 'icons', f'{n}.png'), f'contact-bridge-chrome/icons/{n}.png')
    print(out, os.path.getsize(out), 'bytes')


if __name__ == '__main__':
    main()
