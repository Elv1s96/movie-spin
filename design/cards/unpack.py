#!/usr/bin/env python3
"""Розпаковує макет Claude Design («Кінолесо · Картки - Слова.html») у читабельні файли.

Формат той самий, що й у бінго (див. design/bingo/unpack.py): зовнішній файл
містить екрани, кожен екран — пакунок зі своєю розміткою і спільними
компонентами. Вбудовані шрифти (@font-face) викидаємо — вони дають майже всю вагу.

Запуск із кореня репозиторію (другий аргумент — тека для екранів, типово screens):
    python3 design/cards/unpack.py "design/Кінолесо · Картки - Слова.html"
    python3 design/cards/unpack.py "design/Кінолесо · Картки - Гра.html" game
    python3 design/cards/unpack.py "design/Кінолесо · Картки - Компоненти.html" components
"""
import base64
import gzip
import json
import os
import re
import sys


def block(html, name):
    m = re.search(
        r'<script type="__bundler/%s">\s*(.*?)\s*</script>' % name, html, re.S
    )
    return json.loads(m.group(1)) if m else None


def payload(entry):
    data = base64.b64decode(entry['data'])
    if entry.get('compressed'):
        data = gzip.decompress(data)
    return data.decode('utf-8')


def strip_fonts(html):
    return re.sub(r'(/\*[^*]*\*/\s*)?@font-face\s*\{[^}]*\}\s*', '', html)


def main():
    src = sys.argv[1]
    sub = sys.argv[2] if len(sys.argv) > 2 else 'screens'
    out = os.path.dirname(os.path.abspath(__file__))
    os.makedirs(os.path.join(out, sub), exist_ok=True)

    outer = open(src, encoding='utf-8').read()
    manifest = block(outer, 'manifest')
    order = block(outer, 'page_order')
    board = block(outer, 'template')
    frames = dict(
        (uuid, (title, width))
        for uuid, title, width in re.findall(
            r'about:blank#([0-9a-f-]+)" title="([^"]+)" width="(\d+)"', board
        )
    )

    for i, uuid in enumerate(order, 1):
        title, width = frames.get(uuid, ('', ''))
        page = payload(manifest[uuid])
        template = strip_fonts(block(page, 'template') or page)
        name = '%02d-%s' % (i, 'phone' if width == '375' else 'laptop')
        with open(os.path.join(out, sub, name + '.html'), 'w', encoding='utf-8') as f:
            f.write('<!-- Екран макета: %s (ширина %spx) -->\n' % (title, width))
            f.write(template)
        print('%s/%s.html  %s' % (sub, name, title))


if __name__ == '__main__':
    main()
