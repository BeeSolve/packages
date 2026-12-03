import { describe, expect, it } from "bun:test";

import { parseParams } from "../src/params";

describe("parseParams", () => {
  it("applies the defaults for an empty query", () => {
    expect(parseParams("")).toEqual({
      dpr: 1,
      fit: "clip",
      q: 75,
      rot: 0,
      original: false,
      placeholder: false,
    });
  });

  it("parses crop, fit and background", () => {
    expect(parseParams("fit=crop&w=10&h=10&crop=bottom,right&bg=80ff0000")).toMatchObject({
      fit: "crop",
      crop: "bottom,right",
      bg: 0xff000080,
    });
    expect(parseParams("fit=fill&w=10&h=10&bg=ABC").bg).toBe(0xaabbccff);
    expect(parseParams("bg=000000").bg).toBe(0x000000ff);
  });

  it("parses every parameter", () => {
    expect(
      parseParams("w=400&h=300&dpr=2&fit=max&q=60&fm=jpg&rot=90&flip=hv&placeholder=1"),
    ).toEqual({
      w: 400,
      h: 300,
      dpr: 2,
      fit: "max",
      q: 60,
      fm: "jpg",
      rot: 90,
      flip: "hv",
      original: false,
      placeholder: true,
    });
    expect(parseParams("original=1")).toMatchObject({ original: true });
  });

  it("accepts the limits", () => {
    expect(parseParams("w=8192&h=1&dpr=3&q=100")).toMatchObject({ w: 8192, h: 1, dpr: 3, q: 100 });
    expect(parseParams("q=1")).toMatchObject({ q: 1 });
  });

  it("normalizes the query before parsing", () => {
    expect(parseParams("W=0300&FIT=MAX&utm_source=x")).toMatchObject({ w: 300, fit: "max" });
  });

  it("rejects values above the limits with a readable message", () => {
    expect(() => parseParams("w=8193")).toThrow("w");
    expect(() => parseParams("h=9000")).toThrow("h");
    expect(() => parseParams("dpr=4")).toThrow("dpr");
    expect(() => parseParams("q=101")).toThrow("q");
  });

  it("rejects values below the limits", () => {
    expect(() => parseParams("w=0")).toThrow("w");
    expect(() => parseParams("dpr=0.5")).toThrow("dpr");
    expect(() => parseParams("q=0")).toThrow("q");
  });

  it("rejects invalid and unsupported values", () => {
    expect(() => parseParams("w=abc")).toThrow();
    expect(() => parseParams("fit=crop")).toThrow("crop");
    expect(() => parseParams("fm=avif")).toThrow("fm");
    expect(() => parseParams("rot=45")).toThrow("rot");
    expect(() => parseParams("flip=x")).toThrow("flip");
    expect(() => parseParams("placeholder=yes")).toThrow("placeholder");
    expect(() => parseParams("blur=10")).toThrow("blur");
  });

  it("lists the offending parameter in an invalid parameters error", () => {
    expect(() => parseParams("w=9999")).toThrow("Invalid image parameters");
  });
});

describe("parseParams focal point", () => {
  it("parses the hyphenated keys and the crop value", () => {
    expect(
      parseParams("fit=crop&w=10&h=10&crop=focalpoint&fp-x=0.25&fp-y=0.75&fp-z=2.5"),
    ).toMatchObject({ crop: "focalpoint", "fp-x": 0.25, "fp-y": 0.75, "fp-z": 2.5 });
  });

  it("leaves the keys out when they are defaults", () => {
    const params = parseParams("fit=crop&w=10&h=10&crop=focalpoint&fp-x=0.5&fp-z=1");
    expect(params.crop).toBeUndefined();
    expect(params["fp-x"]).toBeUndefined();
    expect(params["fp-z"]).toBeUndefined();
  });

  it("throws the canonicalization error for fp-* without crop=focalpoint", () => {
    expect(() => parseParams("fit=crop&w=10&h=10&fp-x=0.2")).toThrow("needs crop=focalpoint");
    expect(() => parseParams("fit=crop&w=10&h=10&crop=focalpoint&fp-z=101")).toThrow("fp-z");
  });
});
