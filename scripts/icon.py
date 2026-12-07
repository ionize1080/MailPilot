"""Draw the MailPilot mark and the three PagePilot ribbon palettes at display sizes."""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "desktop/icons"
PALETTES = {"jade": ("#26534a", "#23997d", "#c9eae0"), "ocean": ("#2b4370", "#4671d6", "#d3dff9"),
            "graphite": ("#313843", "#515e6f", "#d8dee4")}
SCALE = 10

def artwork(kind, colors):
    ink, accent, pale = colors
    im = Image.new("RGBA", (64*SCALE, 64*SCALE))
    d = ImageDraw.Draw(im)
    def points(coords):
        return [tuple(round(x*SCALE) for x in p) for p in coords]
    def box(coords):
        return tuple(round(x*SCALE) for x in coords)
    def line(coords, color, width=3):
        d.line(points(coords), fill=color, width=round(width*SCALE), joint="curve")
        for x,y in (coords[0],coords[-1]):
            d.ellipse(box((x-width/2,y-width/2,x+width/2,y+width/2)), fill=color)
    def circle(coords, fill, stroke=None, w=1):
        d.ellipse(box(coords), fill=fill, outline=stroke, width=round(w*SCALE))
    def poly(coords, color):
        d.polygon(points(coords), fill=color)
    if kind == "brand":
        d.rounded_rectangle(box((1,1,63,63)), radius=15*SCALE, fill=ink)
        poly([(8,22),(51,11),(39,46),(27,38),(19,49),(18,34)], pale)
        poly([(8,22),(51,11),(23,31)], "white")
        poly([(23,31),(51,11),(27,38),(19,49)], accent)
        line([(35,51),(44,51)], pale, 2)
        line([(40,45),(53,45)], pale, 2)
    elif kind == "search":
        line([(39,39),(56,56)], ink, 9)
        circle((4,4,47,47), ink)
        circle((10,10,41,41), pale)
        circle((15,15,36,36), "white")
        line([(18,29),(24,23),(28,26),(34,19)], accent, 4)
    elif kind == "ai":
        poly([(10,38),(10,58),(30,44)], ink)
        d.rounded_rectangle(box((4,14,49,48)),radius=10*SCALE,fill=ink)
        line([(14,27),(28,27)], "white", 4)
        line([(14,36),(23,36)], pale, 4)
        x,y,r = 45,19,17
        poly([(x,y-r-2),(x+6,y-6),(x+r+2,y),(x+6,y+6),(x,y+r+2),
              (x-6,y+6),(x-r-2,y),(x-6,y-6)], "white")
        poly([(x,y-r),(x+r*.29,y-r*.29),(x+r,y),(x+r*.29,y+r*.29),
              (x,y+r),(x-r*.29,y+r*.29),(x-r,y),(x-r*.29,y-r*.29)], accent)
    else:
        gear=[]
        for i in range(8):
            for step,r in ((-.5,20),(-.28,20),(-.19,26),(.19,26),(.28,20)):
                a=(i+step)*math.pi/4
                gear.append((32+r*math.cos(a),32+r*math.sin(a)))
        poly(gear,ink)
        circle((15,15,49,49),accent)
        circle((21,21,43,43),pale)
        circle((26,26,38,38),ink)
    if kind == "brand":
        return im
    # One light edge keeps the silhouette visible against Office's dark ribbon.
    outline = Image.new("RGBA", im.size, pale)
    outline.putalpha(im.getchannel("A").filter(ImageFilter.MaxFilter(2*SCALE+1)))
    return Image.alpha_composite(outline, im)

if __name__=="__main__":
    ICONS.mkdir(parents=True,exist_ok=True)
    for palette,colors in PALETTES.items():
        for kind in ("brand","search","ai","settings"):
            image=artwork(kind,colors)
            image.resize((96,96),Image.Resampling.LANCZOS).save(ICONS/f"{palette}-{kind}.png")
            if kind != "brand":
                sizes = [(n,n) for n in (32,40,48,56,64,72,80,96,112,128)]
                frames = [image.resize(s,Image.Resampling.LANCZOS) for s in sizes]
                # .NET Framework Icon.ToBitmap reads the pixel data directly.
                # PNG-compressed ICO frames of the right size can decode as noise.
                frames[-1].save(ICONS/f"{palette}-{kind}.ico", sizes=sizes, append_images=frames[:-1], bitmap_format="bmp")
    mark=artwork("brand", PALETTES["jade"])
    for size in (16,20,24,32,40,48,64,80):
        mark.resize((size,size),Image.Resampling.LANCZOS).save(ROOT/"docs"/f"icon-{size}.png")
    mark.resize((256,256),Image.Resampling.LANCZOS).save(ICONS/"mailpilot.ico",
        sizes=[(n,n) for n in (16,20,24,32,40,48,64,128,256)])
