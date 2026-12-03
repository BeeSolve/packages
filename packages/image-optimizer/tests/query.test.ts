import { describe, expect, it } from "bun:test";

import { canonicalizeQuery, formatFraction, isRotation, supportedQueryKeys } from "../src/query";

function canonical(query: string): string {
  const result = canonicalizeQuery(query);
  if ("error" in result) throw new Error(result.error);
  return result.query;
}

function errorOf(query: string): string {
  const result = canonicalizeQuery(query);
  if ("query" in result) throw new Error(`Expected an error, got "${result.query}"`);
  return result.error;
}

describe("canonicalizeQuery", () => {
  it("returns an empty string for an empty query", () => {
    expect(canonical("")).toBe("");
    expect(canonical("?")).toBe("");
    expect(canonical("&&")).toBe("");
  });

  it("drops values equal to their default", () => {
    expect(canonical("fit=clip&w=300")).toBe(canonical("w=300"));
    expect(canonical("fit=clip&dpr=1&rot=0&q=75&placeholder=0")).toBe("");
  });

  it("keeps original=1, drops original=0 and rejects other values", () => {
    expect(canonical("original=1")).toBe("original=1");
    expect(canonical("original=0&w=100")).toBe("w=100");
    expect(canonical("ORIGINAL=1&q=75&fit=clip&dpr=1&placeholder=0")).toBe("original=1");
    expect(errorOf("original=yes")).toContain('"original" must be 0 or 1');
  });

  it("rejects original=1 combined with any other supported parameter", () => {
    for (const other of ["w=100", "fm=webp", "placeholder=1", "rect=0,0,5,5", "q=80", "rot=90"]) {
      const message = errorOf(`original=1&${other}`);
      expect(message).toContain('"original" can not be combined');
      expect(message).toContain(other.split("=")[0] ?? "");
    }
  });

  it("keeps values that differ from the default", () => {
    expect(canonical("fit=max&dpr=2&rot=90&q=80&placeholder=1")).toBe(
      "dpr=2&fit=max&placeholder=1&q=80&rot=90",
    );
  });

  it("is insensitive to parameter order", () => {
    expect(canonical("h=2&w=1")).toBe("h=2&w=1");
    expect(canonical("w=1&h=2")).toBe(canonical("h=2&w=1"));
  });

  it("keeps the last value of duplicated keys", () => {
    expect(canonical("w=100&w=200")).toBe("w=200");
    expect(canonical("w=100&W=200")).toBe("w=200");
  });

  it("lowercases keys and enum values", () => {
    expect(canonical("W=300&FIT=MAX&FM=WebP&Flip=HV")).toBe("fit=max&flip=hv&fm=webp&w=300");
  });

  it("normalizes numeric values", () => {
    expect(canonical("w=0300")).toBe("w=300");
    expect(canonical("w=300.0")).toBe("w=300");
    expect(canonical("dpr=2.0")).toBe("dpr=2");
    expect(canonical("dpr=1.50")).toBe("dpr=1.5");
    expect(canonical("q=075")).toBe("");
  });

  it("decodes percent-encoded values", () => {
    expect(canonical("w=3%30%30")).toBe("w=300");
  });

  it("drops empty values and valueless keys", () => {
    expect(canonical("w=&h&fit=max")).toBe("fit=max");
  });

  it("drops unknown keys such as tracking parameters", () => {
    expect(canonical("utm_source=newsletter&w=300&fbclid=abc")).toBe("w=300");
  });

  it("is idempotent", () => {
    const first = canonical("H=200&w=0300&fit=CLIP&utm=1&dpr=2.0&fm=jpg");
    expect(canonical(first)).toBe(first);
  });

  it("returns an error for unsupported imgix parameters", () => {
    expect(errorOf("w=300&blur=20")).toContain("blur");
    expect(errorOf("BLUR=20")).toContain("blur");
    expect(errorOf("fill=solid")).toContain("bg");
    expect(errorOf("fill-color=ff0000")).toContain("bg");
  });

  it("returns an error for unsupported fit values", () => {
    for (const fit of ["min", "clamp", "facearea"]) {
      expect(errorOf(`fit=${fit}`)).toContain(fit);
    }
    expect(errorOf("fit=MIN")).toContain("min");
  });

  it("returns an error for invalid values", () => {
    expect(errorOf("fit=stretch")).toContain("fit");
    expect(errorOf("fm=avif")).toContain("fm");
    expect(errorOf("flip=x")).toContain("flip");
    expect(errorOf("w=abc")).toContain("w");
    expect(errorOf("w=-5")).toContain("w");
    expect(errorOf("w=1e3")).toContain("w");
    expect(errorOf("w=300.5")).toContain("integer");
    expect(errorOf("rot=45")).toContain("rot");
    expect(errorOf("rot=360")).toContain("rot");
    expect(errorOf("placeholder=yes")).toContain("placeholder");
    expect(errorOf("w=%E0%A4%A")).toContain("percent-encoding");
    expect(errorOf("w=12345678901")).toContain("w");
  });

  it("accepts every supported key", () => {
    const all = canonical(
      "w=100&h=100&dpr=2&fit=crop&crop=top&bg=ff0000&q=60&fm=png&rect=1,2,3,4&rot=180&flip=v&placeholder=1",
    );
    const focal = canonical("w=100&h=100&fit=crop&crop=focalpoint&fp-x=0.1&fp-y=0.2&fp-z=3");
    for (const key of supportedQueryKeys.filter((supported) => supported !== "original")) {
      expect(key.startsWith("fp-") ? focal : all).toContain(`${key}=`);
    }
    expect(canonical("original=1")).toContain("original=");
  });
});

describe("canonicalizeQuery bg", () => {
  it("normalizes hex colours to rrggbb or aarrggbb with alpha first", () => {
    expect(canonical("bg=F00")).toBe("bg=ff0000");
    expect(canonical("bg=%23ff0000")).toBe("bg=ff0000");
    expect(canonical("bg=ffff0000")).toBe("bg=ff0000");
    expect(canonical("bg=8f00")).toBe("bg=88ff0000");
    expect(canonical("bg=80FF0000")).toBe("bg=80ff0000");
    expect(canonical("bg=")).toBe("");
  });

  it("rejects colours that are not hex with 3, 4, 6 or 8 digits", () => {
    for (const value of ["red", "ff", "fffff", "ggg", "ff00000000"]) {
      expect(errorOf(`bg=${value}`)).toContain("bg");
    }
  });
});

describe("canonicalizeQuery fit and crop", () => {
  it("accepts crop, fill and fillmax with both dimensions", () => {
    expect(canonical("fit=crop&w=100&h=50")).toBe("fit=crop&h=50&w=100");
    expect(canonical("fit=fill&w=100&h=50&bg=fff")).toBe("bg=ffffff&fit=fill&h=50&w=100");
    expect(canonical("fit=fillmax&w=100&h=50")).toBe("fit=fillmax&h=50&w=100");
  });

  it("requires width and height for crop, fill and fillmax", () => {
    for (const fit of ["crop", "fill", "fillmax"]) {
      expect(errorOf(`fit=${fit}&w=100`)).toContain("both");
      expect(errorOf(`fit=${fit}&h=100`)).toContain("both");
      expect(errorOf(`fit=${fit}`)).toContain("both");
    }
  });

  it("normalizes crop positions to one vertical and one horizontal edge", () => {
    const base = "fit=crop&w=10&h=10";
    expect(canonical(`${base}&crop=Left,Top`)).toBe("crop=top,left&fit=crop&h=10&w=10");
    expect(canonical(`${base}&crop=top,left`)).toBe(canonical(`${base}&crop=left,top`));
    expect(canonical(`${base}&crop=right`)).toBe("crop=right&fit=crop&h=10&w=10");
    expect(canonical(`${base}&crop=center`)).toBe("fit=crop&h=10&w=10");
    expect(canonical(`${base}&crop=top,center`)).toBe("crop=top&fit=crop&h=10&w=10");
  });

  it("rejects unsupported and contradicting crop values", () => {
    const base = "fit=crop&w=10&h=10";
    for (const value of ["faces", "edges", "top,bottom", "left,right"]) {
      expect(errorOf(`${base}&crop=${value}`)).toContain("crop");
    }
  });

  it("allows crop positions only with crop, fill and fillmax", () => {
    expect(errorOf("w=10&h=10&crop=top")).toContain("crop");
    expect(errorOf("w=10&h=10&fit=max&crop=top")).toContain("crop");
    expect(canonical("w=10&h=10&crop=center")).toBe("h=10&w=10");
  });
});

describe("canonicalizeQuery rect", () => {
  it("normalizes to x,y,w,h integers", () => {
    expect(canonical("rect=0,10,200,100")).toBe("rect=0,10,200,100");
    expect(canonical("rect=%2000, 010 ,0200,100")).toBe("rect=0,10,200,100");
    expect(canonical("rect=1%2C2%2C3%2C4")).toBe("rect=1,2,3,4");
  });

  it("sorts it with the other keys", () => {
    expect(canonical("w=100&rect=0,0,10,10&fit=max")).toBe("fit=max&rect=0,0,10,10&w=100");
  });

  it("rejects malformed values, floats, keywords, negatives and empty regions", () => {
    for (const value of [
      "1,2,3",
      "1,2,3,4,5",
      "a,b,c,d",
      "-1,0,10,10",
      "0.5,0,.5,1",
      "0.5,0,1.,1",
      "0.5,0,0.00001,1",
      "0,0,0.0,0.5",
      "0,0,5,0.00004",
      "full,0,5,5",
      "0,left,5,5",
      "top,0,5,5",
      "0,0,left,5",
      "0,0,5,middle",
      "0,0,5,center",
      "0,right,5,5",
      "leftx,0,5,5",
      "0,0,full,fullx",
      "0.12345678901,0,5,5",
      "0,0,0,5",
      "0,0,5,0",
      "center,center,5,5",
      "0,0,1234567890,5",
    ]) {
      expect(errorOf(`rect=${value}`)).toContain("rect");
    }
  });
});

describe("canonicalizeQuery rect fractions", () => {
  it("keeps a decimal point as the mark of a fraction and trims to 4 decimals", () => {
    expect(canonical("rect=0.5,0.25,0.5,0.5")).toBe("rect=0.5,0.25,0.5,0.5");
    expect(canonical("rect=0.50,0.2500,1.0,01.50")).toBe("rect=0.5,0.25,1.0,1.5");
    expect(canonical("rect=0.00004999,0.12344,0.5,1.99996")).toBe("rect=0.0,0.1234,0.5,2.0");
  });

  it("treats plain integers as pixels, so 1 and 1.0 stay different", () => {
    expect(canonical("rect=1,1,1,1")).toBe("rect=1,1,1,1");
    expect(canonical("rect=1.0,1.0,1.0,1.0")).toBe("rect=1.0,1.0,1.0,1.0");
  });

  it("accepts full for w and h and mixes units", () => {
    expect(canonical("rect=10,0.5,full,0.5")).toBe("rect=10,0.5,full,0.5");
    expect(canonical("rect=0,0,FULL,%20full")).toBe("rect=0,0,full,full");
  });
});

describe("canonicalizeQuery rect keywords", () => {
  it("accepts the x keywords for x and the y keywords for y, lowercased", () => {
    expect(canonical("rect=left,top,10,10")).toBe("rect=left,top,10,10");
    expect(canonical("rect=CENTER,%20Middle ,0.5,full")).toBe("rect=center,middle,0.5,full");
    expect(canonical("rect=right,bottom,0.5,0.5")).toBe("rect=right,bottom,0.5,0.5");
    expect(canonical("rect=1,middle,2,2")).toBe("rect=1,middle,2,2");
    expect(canonical("rect=center,0.5,2,2")).toBe("rect=center,0.5,2,2");
  });

  it("names the keywords in the error", () => {
    expect(errorOf("rect=0,center,5,5")).toContain("left|center|right");
  });
});

describe("isRotation", () => {
  it("accepts quarter turns only", () => {
    expect([0, 90, 180, 270].every(isRotation)).toBe(true);
    expect([45, 360, -90, 1.5, Number.NaN].some(isRotation)).toBe(false);
  });
});

describe("focal point parameters", () => {
  const base = "fit=crop&w=100&h=100&crop=focalpoint";

  it("accepts the keys with a hyphen", () => {
    expect(supportedQueryKeys).toContain("fp-x");
    expect(canonical(`${base}&fp-x=0.25&fp-y=0.75&fp-z=2`)).toBe(
      "crop=focalpoint&fit=crop&fp-x=0.25&fp-y=0.75&fp-z=2&h=100&w=100",
    );
  });

  it("drops defaults and the crop value when nothing is left", () => {
    expect(canonical(`${base}&fp-x=0.5&fp-y=0.50&fp-z=1.0`)).toBe("fit=crop&h=100&w=100");
    expect(canonical(base)).toBe("fit=crop&h=100&w=100");
    expect(canonical(`${base}&fp-x=0.2`)).toBe("crop=focalpoint&fit=crop&fp-x=0.2&h=100&w=100");
    expect(canonical(`${base}&fp-z=3`)).toBe("crop=focalpoint&fit=crop&fp-z=3&h=100&w=100");
  });

  it("rounds to 4 decimals and trims zeros", () => {
    expect(canonical(`${base}&fp-x=0.33333&fp-y=0.12340&fp-z=1.50004`)).toBe(
      "crop=focalpoint&fit=crop&fp-x=0.3333&fp-y=0.1234&fp-z=1.5&h=100&w=100",
    );
    expect(canonical(`${base}&fp-x=0.00004&fp-y=1.0`)).toBe(
      "crop=focalpoint&fit=crop&fp-x=0&fp-y=1&h=100&w=100",
    );
    expect(canonical(`${base}&fp-z=1.00004`)).toBe("fit=crop&h=100&w=100");
    expect(formatFraction(0.1 + 0.2)).toBe("0.3");
  });

  it("makes equivalent spellings share one query", () => {
    expect(canonical(`FP-X=.5&${base}&fp-x=0.25`)).toBe(canonical(`${base}&fp-x=0.250`));
    expect(canonical("fit=crop&w=1&h=1&crop=FocalPoint&fp-x=0.1")).toBe(
      canonical("fit=crop&w=1&h=1&crop=focalpoint&fp-x=0.10"),
    );
  });

  it("rejects fp-* without crop=focalpoint, even at the default", () => {
    expect(errorOf("fit=crop&w=1&h=1&fp-x=0.2")).toContain('"fp-x" needs crop=focalpoint');
    expect(errorOf("fit=crop&w=1&h=1&fp-z=1")).toContain('"fp-z" needs crop=focalpoint');
    expect(errorOf("fit=crop&w=1&h=1&crop=top&fp-y=0.5")).toContain("needs crop=focalpoint");
    expect(errorOf("w=1&h=1&fp-y=0.5")).toContain("needs crop=focalpoint");
  });

  it("needs fit=crop for crop=focalpoint", () => {
    expect(errorOf("crop=focalpoint")).toContain("needs fit=crop");
    expect(errorOf("fit=fill&w=1&h=1&crop=focalpoint")).toContain("needs fit=crop");
    expect(errorOf("fit=crop&crop=focalpoint&w=1")).toContain('needs both "w" and "h"');
  });

  it("rejects malformed and out of range values", () => {
    for (const value of ["abc", "-0.1", "1.01", "2", "1e-3", "0,5", "0.5.5"]) {
      expect(errorOf(`${base}&fp-x=${value}`)).toContain('"fp-x" must be 0 to 1');
      expect(errorOf(`${base}&fp-y=${value}`)).toContain('"fp-y"');
    }
    for (const value of ["0", "0.99", "100.5", "101", "-1", "x", "1e1"]) {
      expect(errorOf(`${base}&fp-z=${value}`)).toContain('"fp-z" must be 1 to 100');
    }
    expect(canonical(`${base}&fp-z=100`)).toContain("fp-z=100");
  });

  it("rejects focalpoint combined with edges", () => {
    expect(errorOf("fit=crop&w=1&h=1&crop=focalpoint,top")).toContain('"crop"');
  });

  it("ignores empty values like other parameters", () => {
    expect(canonical(`${base}&fp-x=&fp-z=`)).toBe("fit=crop&h=100&w=100");
  });
});

describe("canonicalizeQuery crop=entropy", () => {
  const base = "fit=crop&w=100&h=100";

  it("keeps crop=entropy in canonical order and case", () => {
    expect(canonical(`h=100&w=100&CROP=Entropy&fit=crop`)).toBe(
      "crop=entropy&fit=crop&h=100&w=100",
    );
  });

  it("needs fit=crop", () => {
    expect(errorOf("crop=entropy")).toContain("needs fit=crop");
    expect(errorOf("fit=fill&w=1&h=1&crop=entropy")).toContain("needs fit=crop");
    expect(errorOf("fit=fillmax&w=1&h=1&crop=entropy")).toContain("needs fit=crop");
  });

  it("rejects fp-* and edge values", () => {
    expect(errorOf(`${base}&crop=entropy&fp-x=0.2`)).toContain("needs crop=focalpoint");
    expect(errorOf(`${base}&crop=entropy&fp-z=2`)).toContain("needs crop=focalpoint");
    expect(errorOf(`${base}&crop=entropy,top`)).toContain('"crop"');
    expect(errorOf(`${base}&crop=top,entropy`)).toContain('"crop"');
    expect(errorOf(`${base}&crop=entropy,focalpoint`)).toContain('"crop"');
  });
});
