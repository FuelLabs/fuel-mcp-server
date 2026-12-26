import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { checkIndexHealth } from "./health";

describe("checkIndexHealth", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "health-test-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reports ready when index.json is non-empty", () => {
    fs.writeFileSync(path.join(dir, "index.json"), '{"items":[]}');
    expect(checkIndexHealth(dir)).toEqual({ status: "ready", ready: true });
  });

  it("reports empty when index.json has zero bytes", () => {
    fs.writeFileSync(path.join(dir, "index.json"), "");
    expect(checkIndexHealth(dir)).toEqual({ status: "empty", ready: false });
  });

  it("reports missing when index dir or file does not exist", () => {
    expect(checkIndexHealth(dir)).toEqual({ status: "missing", ready: false });
    expect(checkIndexHealth(path.join(dir, "nope"))).toEqual({ status: "missing", ready: false });
  });

  it("reports error on other stat failures", () => {
    const spy = spyOn(fs, "statSync").mockImplementation(() => {
      throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    });
    try {
      expect(checkIndexHealth(dir)).toEqual({ status: "error", ready: false });
    } finally {
      spy.mockRestore();
    }
  });

  it("never reads index.json content (stat only)", () => {
    fs.writeFileSync(path.join(dir, "index.json"), "x".repeat(1024));
    const readSpy = spyOn(fs, "readFileSync");
    const statSpy = spyOn(fs, "statSync");
    try {
      expect(checkIndexHealth(dir).ready).toBe(true);
      expect(readSpy).not.toHaveBeenCalled();
      expect(statSpy).toHaveBeenCalledWith(`${dir}/index.json`);
    } finally {
      readSpy.mockRestore();
      statSpy.mockRestore();
    }
  });
});
