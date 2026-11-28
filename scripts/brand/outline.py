import json, sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

fonts = {}

def load(path, wght):
    key = (path, wght)
    if key not in fonts:
        f = TTFont(path)
        if "fvar" in f:
            f = instancer.instantiateVariableFont(f, {"wght": wght})
        fonts[key] = (f, kerning(f))
    return fonts[key]

def kerning(f):
    pairs = {}
    if "GPOS" not in f:
        return pairs
    gpos = f["GPOS"].table
    for feature in gpos.FeatureList.FeatureRecord:
        if feature.FeatureTag != "kern":
            continue
        for i in feature.Feature.LookupListIndex:
            lookup = gpos.LookupList.Lookup[i]
            for sub in lookup.SubTable:
                if lookup.LookupType == 9:
                    sub = sub.ExtSubTable
                if getattr(sub, "LookupType", 2) != 2 and lookup.LookupType not in (2, 9):
                    continue
                cover = sub.Coverage.glyphs
                if sub.Format == 1:
                    for g1, ps in zip(cover, sub.PairSet):
                        for r in ps.PairValueRecord:
                            v = getattr(r.Value1, "XAdvance", 0) or 0
                            pairs.setdefault((g1, r.SecondGlyph), v)
                elif sub.Format == 2:
                    c1, c2 = sub.ClassDef1.classDefs, sub.ClassDef2.classDefs
                    for g1 in cover:
                        row = sub.Class1Record[c1.get(g1, 0)]
                        for g2 in f.getGlyphOrder():
                            v = getattr(row.Class2Record[c2.get(g2, 0)].Value1, "XAdvance", 0) or 0
                            if v:
                                pairs.setdefault((g1, g2), v)
    return pairs

out = []
for run in json.loads(sys.stdin.buffer.read().decode("utf-8")):
    f, kern = load(run["font"], run.get("wght", 400))
    scale = run["size"] / f["head"].unitsPerEm
    cmap, glyphs, hmtx = f.getBestCmap(), f.getGlyphSet(), f["hmtx"]
    pen = SVGPathPen(glyphs, ntos=lambda v: ("%.2f" % v).rstrip("0").rstrip("."))
    x, prev = 0.0, None
    names = [cmap[ord(c)] for c in run["text"]]
    for n, name in enumerate(names):
        if prev:
            x += kern.get((prev, name), 0)
        glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, x * scale, 0)))
        x += hmtx[name][0] + (run.get("track", 0) * f["head"].unitsPerEm if n < len(names) - 1 else 0)
        prev = name
    out.append({"d": pen.getCommands(), "width": round(x * scale, 2), "cap": round(f["OS/2"].sCapHeight * scale, 2)})
print(json.dumps(out))
