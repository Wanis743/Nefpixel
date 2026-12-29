import { describe, it, expect } from "vitest";
import { specValueFor, matchesSpecFilters, computeSpecFacets } from "../../src/lib/specFacets";
import { getProductAttributes, componentPowerDrawW } from "../../src/lib/productSpecs";
import { makeProduct } from "./fixtures";

describe("specFacets & productSpecs", () => {
  const cpuAm5 = makeProduct({ name: "AMD Ryzen 7 7800X3D", specs: ["Socket AM5", "8 cœurs"], attributes: { socket: "AM5", tdpW: 120 } });
  const cpuIntel = makeProduct({ name: "Intel Core i5-14600KF", specs: ["LGA 1700", "14 cores"] });
  const moboDdr5 = makeProduct({ name: "MSI B650 Tomahawk WiFi", specs: ["Socket AM5", "DDR5", "ATX"] });
  const gpu = makeProduct({ name: "ASUS GeForce RTX 4070 SUPER 12GB GDDR6X", specs: ["12 GB VRAM"] });
  const psu = makeProduct({ name: "Corsair RM850e ATX 3.1 850W Gold", specs: ["850W", "80+ Gold"] });
  const ssd = makeProduct({ name: "Samsung 990 Pro 2TB NVMe SSD", specs: ["2 To", "PCIe 4.0"] });

  it("extracts socket, RAM generation, VRAM, PSU watts and capacities", () => {
    expect(specValueFor(cpuAm5, "socket")).toBe("AM5");
    expect(specValueFor(cpuIntel, "socket")).toBe("LGA1700");
    expect(specValueFor(moboDdr5, "ram")).toBe("DDR5");
    expect(specValueFor(gpu, "vram")).toBe("12");
    expect(specValueFor(psu, "w")).toBe("850");
    expect(specValueFor(ssd, "cap")).toBe("2000");
  });

  it("applies OR within a facet key and AND across facet keys", () => {
    const f1 = { socket: ["AM5", "LGA1851"], ram: ["DDR5"] };
    expect(matchesSpecFilters(moboDdr5, f1)).toBe(true);
    expect(matchesSpecFilters(cpuAm5, f1)).toBe(false); // AM5 matches socket but has no DDR5 ramType
    expect(matchesSpecFilters(cpuIntel, f1)).toBe(false);
    expect(matchesSpecFilters(cpuIntel, { socket: ["AM5"] })).toBe(false);
    expect(matchesSpecFilters(cpuAm5, {})).toBe(true);
    expect(matchesSpecFilters(cpuAm5, undefined)).toBe(true);
  });

  it("computes facet groups with counts and labels", () => {
    const groups = computeSpecFacets([cpuAm5, cpuIntel, moboDdr5, gpu, psu], (fr, en) => en, "en");
    const socketGroup = groups.find((g) => g.key === "socket");
    expect(socketGroup).toBeTruthy();
    const am5Opt = socketGroup!.options.find((o) => o.value === "AM5");
    expect(am5Opt?.count).toBe(2);
  });

  it("parses attributes and estimates component power draw for PSU sizing", () => {
    const attrs = getProductAttributes(cpuAm5);
    expect(attrs.socket).toBe("AM5");
    expect(attrs.tdpW).toBe(120);
    expect(componentPowerDrawW(gpu)).toBeGreaterThanOrEqual(200); // RTX 4070 class TDP
    const psuAttrs = getProductAttributes(psu);
    expect(psuAttrs.powerW).toBe(850);
  });
});
