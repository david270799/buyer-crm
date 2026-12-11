import { describe, expect, it } from "vitest";

import { fitSide } from "./shrink";

describe("fitSide", () => {
  it("keeps the proportions and the long side at most 2000 px", () => {
    expect(fitSide(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitSide(3024, 4032)).toEqual({ width: 1500, height: 2000 });
  });
  it("never makes a photo larger", () => {
    expect(fitSide(1200, 900)).toEqual({ width: 1200, height: 900 });
  });
});
