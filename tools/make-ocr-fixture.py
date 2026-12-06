from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
out=Path('.verification/ocr-fixture.png')
out.parent.mkdir(parents=True,exist_ok=True)
image=Image.new('RGB',(1100,260),'white')
font=ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf',85)
ImageDraw.Draw(image).text((45,75),'HELLO WORLD',font=font,fill='black')
image.save(out)
