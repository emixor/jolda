/**
 * Префлайт: документы, которые останавливают фуру.
 * NO_ORIGIN блокирует; фитосанитар для продовольствия; Танба для обуви;
 * EAC «могут спросить» для посуды; место DAP для DAP-историй.
 */
import { describe, expect, test } from "bun:test";
import { computePreflight, storyToShipment, getStory } from "@/engine";

describe("preflight: story-driven checklists", () => {
  test("hoodies (CN, textile): invoice+packing, contract, photos — no origin cert needed", () => {
    const result = computePreflight(storyToShipment(getStory("hoodies")!));
    const codes = result.items.map((i) => i.code);
    expect(codes).toContain("invoice-packing");
    expect(codes).toContain("contract");
    expect(codes).toContain("photos-before-loading");
    expect(codes).not.toContain("origin-cert");
  });

  test("grapes (UZ, produce): phytosanitary + origin cert + queue slot", () => {
    const result = computePreflight(storyToShipment(getStory("grapes")!));
    const codes = result.items.map((i) => i.code);
    expect(codes).toContain("phytosanitary");
    expect(codes).toContain("origin-cert");
    expect(codes).toContain("queue-slot");
  });

  test("grapes: promised certificate (fixture) stays blocking — it is not evidence yet", () => {
    const ship = storyToShipment(getStory("grapes")!);
    const result = computePreflight(ship);
    const cert = result.items.find((i) => i.code === "origin-cert")!;
    expect(cert.severity).toBe("blocking");
    expect(cert.hintRu).toContain("ОБЕЩАН");
  });

  test("grapes WITHOUT cert: blocking with explicit НЕТ СЕРТИФИКАТА", () => {
    const ship = storyToShipment(getStory("grapes")!);
    const result = computePreflight({ ...ship, originCertState: "none" });
    const cert = result.items.find((i) => i.code === "origin-cert")!;
    expect(cert.severity).toBe("blocking");
    expect(cert.hintRu).toContain("НЕТ СЕРТИФИКАТА");
  });

  test("grapes WITH verified cert: origin-cert becomes info — 0% earned", () => {
    const ship = storyToShipment(getStory("grapes")!);
    const result = computePreflight({ ...ship, originCertState: "verified" });
    const cert = result.items.find((i) => i.code === "origin-cert")!;
    expect(cert.severity).toBe("info");
    expect(cert.hintRu).toContain("0%");
  });

  test("ceramics (DAP): EAC «могут спросить» + DAP place recorded", () => {
    const result = computePreflight(storyToShipment(getStory("ceramics")!));
    const codes = result.items.map((i) => i.code);
    expect(codes).toContain("eac-note");
    expect(codes).toContain("dap-place");
  });

  test("sneakers: Танба marking is blocking", () => {
    const ship = storyToShipment(getStory("hoodies")!);
    const result = computePreflight({ ...ship, catalogRowId: "sneakers" });
    const marking = result.items.find((i) => i.code === "marking-tanba")!;
    expect(marking.severity).toBe("blocking");
  });

  test("medicine: pharma license blocking", () => {
    const ship = storyToShipment(getStory("hoodies")!);
    const result = computePreflight({ ...ship, catalogRowId: "medicine" });
    const lic = result.items.find((i) => i.code === "pharma-license")!;
    expect(lic.severity).toBe("blocking");
  });
});
