# אייקון האפליקציה: כור ארק (טבעות בצבעי ג'רוויס) על רקע כהה, בכל הגדלים של אנדרואיד.
import sys, math
from PIL import Image, ImageDraw, ImageFilter
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
def icon(n):
    S = n * 4
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([0, 0, S - 1, S - 1], fill=(8, 12, 22, 255))
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    g.ellipse([S * .3, S * .3, S * .7, S * .7], fill=(94, 234, 212, 150))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(S * .08)))
    d = ImageDraw.Draw(img)
    w = max(2, int(S * .045))
    d.arc([S * .12, S * .12, S * .88, S * .88], 200, 520, fill=(94, 234, 212, 255), width=w)
    d.arc([S * .22, S * .22, S * .78, S * .78], 20, 300, fill=(129, 140, 248, 255), width=w)
    d.ellipse([S * .36, S * .36, S * .64, S * .64], fill=(230, 255, 251, 255))
    d.ellipse([S * .40, S * .40, S * .60, S * .60], fill=(94, 234, 212, 255))
    return img.resize((n, n), Image.LANCZOS)
out = sys.argv[1]
import os
for name, n in SIZES.items():
    os.makedirs(f'{out}/mipmap-{name}', exist_ok=True)
    icon(n).save(f'{out}/mipmap-{name}/ic_launcher.png')
icon(512).save(f'{out}/../icon-512.png')
