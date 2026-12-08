import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { BarList, type ChartItem, DonutChart, INTAKE_TONE, PROCESSING_TONE, STATUS_VAR, type StatusTone } from "./parts";

// Bảng màu biểu đồ đọc thẳng từ styles/index.css (một nguồn cho lát donut, marker và thanh tỷ lệ). Đọc bằng fs vì Vitest chạy với css: false.
const css = readFileSync(resolve(process.cwd(), "src/styles/index.css"), "utf8");
function palette(selector: ":root" | ".dark"): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const block = start < 0 ? "" : css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(--chart-[a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
const light = palette(":root");
const dark = palette(".dark");

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const distance = (a: string, b: string) => [1, 3, 5].reduce((sum, i) => sum + (parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) ** 2, 0) ** 0.5;

const TONES = Object.keys(STATUS_VAR) as StatusTone[];
const PROCESSING_ORDER = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"] as const;

describe("bảng màu biểu đồ báo cáo", () => {
  it("mỗi tông có biến riêng và đủ giá trị ở cả light lẫn dark", () => {
    const vars = TONES.map((tone) => STATUS_VAR[tone]);
    expect(new Set(vars).size).toBe(TONES.length);
    for (const name of vars) {
      expect(light[name], `${name} light`).toBeDefined();
      expect(dark[name], `${name} dark`).toBeDefined();
    }
  });

  it("đủ tương phản với nền thẻ: ≥ 3:1 trên #ffffff (light) và #1f1f1f (dark)", () => {
    for (const tone of TONES) {
      const name = STATUS_VAR[tone];
      expect(contrast(light[name]!, "#ffffff"), `${tone} light`).toBeGreaterThanOrEqual(3);
      expect(contrast(dark[name]!, "#1f1f1f"), `${tone} dark`).toBeGreaterThanOrEqual(3);
    }
    expect(light["--chart-gap"]).toBe("#ffffff");
    expect(dark["--chart-gap"]).toBe("#1f1f1f");
  });

  it("các trạng thái trong cùng biểu đồ (kể cả hai lát kề nhau) có màu khác hẳn nhau ở cả hai theme", () => {
    const groups: StatusTone[][] = [Object.values(INTAKE_TONE), PROCESSING_ORDER.map((key) => PROCESSING_TONE[key])];
    for (const group of groups) {
      for (const theme of [light, dark]) {
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            expect(distance(theme[STATUS_VAR[group[i]!]]!, theme[STATUS_VAR[group[j]!]]!), `${group[i]} vs ${group[j]}`).toBeGreaterThan(75);
          }
        }
      }
    }
  });

  it("nhóm Review và nhóm Processing không dùng chung tông", () => {
    const review = new Set<StatusTone>(Object.values(INTAKE_TONE));
    for (const tone of Object.values(PROCESSING_TONE)) expect(review.has(tone)).toBe(false);
  });
});

describe("lát donut, marker chú giải và thanh tỷ lệ dùng cùng màu", () => {
  const items: ChartItem[] = PROCESSING_ORDER.map((key, i) => ({ key, label: key, value: i + 1, tone: PROCESSING_TONE[key], to: `/x/${key}` }));
  const total = items.reduce((sum, item) => sum + item.value, 0);

  it("donut: lát và marker của cùng một trạng thái cùng biến màu; có tên và số cạnh mỗi marker", () => {
    const { container } = render(<MemoryRouter><DonutChart title="Processing status" center="Assigned" items={items} total={total} /></MemoryRouter>);
    for (const item of items) {
      const expected = `var(${STATUS_VAR[item.tone]})`;
      const slice = container.querySelector<SVGCircleElement>(`circle[data-key="${item.key}"]`)!;
      expect(slice.style.stroke).toBe(expected);
      const row = container.querySelector(`a[href="/x/${item.key}"]`)!;
      expect((row.querySelector("[data-marker]") as HTMLElement).style.backgroundColor).toBe(expected);
      expect(row).toHaveTextContent(item.label);
      expect(row).toHaveTextContent(String(item.value));
      expect(row).toHaveTextContent("%");
    }
    // Năm marker có năm hình khác nhau (không chỉ dựa vào màu).
    const shapes = [...container.querySelectorAll("[data-marker]")].map((el) => el.className.split(" ").find((c) => c.startsWith("rounded-") || c.startsWith("[clip-path")));
    expect(new Set(shapes).size).toBe(5);
    // Khe giữa các lát dùng màu nền thẻ để thấy được ở cả hai theme.
    expect((container.querySelector("svg circle:not([data-key])") as SVGCircleElement).style.stroke).toBe("var(--chart-gap)");
  });

  it("thanh tỷ lệ: cùng biến màu với marker của dòng", () => {
    const { container } = render(<MemoryRouter><BarList items={items} total={total} /></MemoryRouter>);
    for (const item of items) {
      const row = container.querySelector(`a[href="/x/${item.key}"]`)!;
      const expected = `var(${STATUS_VAR[item.tone]})`;
      expect((row.querySelector("[data-marker]") as HTMLElement).style.backgroundColor).toBe(expected);
      expect((row.querySelector("[data-bar]") as HTMLElement).style.backgroundColor).toBe(expected);
    }
  });

  it("trạng thái bằng 0: chú giải vẫn hiện đúng màu của trạng thái, không vẽ lát; khi có số liệu thì lát dùng đúng màu đó", () => {
    const zero = items.map((item) => (item.key === "WAITING_FOR_CUSTOMER" ? { ...item, value: 0 } : item));
    const view = render(<MemoryRouter><DonutChart title="Processing status" center="Assigned" items={zero} total={total - 3} /></MemoryRouter>);
    const color = `var(${STATUS_VAR.waiting})`;
    expect(view.container.querySelector('circle[data-key="WAITING_FOR_CUSTOMER"]')).toBeNull();
    const row = view.container.querySelector('a[href="/x/WAITING_FOR_CUSTOMER"]')!;
    expect((row.querySelector("[data-marker]") as HTMLElement).style.backgroundColor).toBe(color);
    expect(row).toHaveTextContent("0%");
    view.rerender(<MemoryRouter><DonutChart title="Processing status" center="Assigned" items={items} total={total} /></MemoryRouter>);
    expect(view.container.querySelector<SVGCircleElement>('circle[data-key="WAITING_FOR_CUSTOMER"]')!.style.stroke).toBe(color);
    expect((view.container.querySelector('a[href="/x/WAITING_FOR_CUSTOMER"] [data-marker]') as HTMLElement).style.backgroundColor).toBe(color);
  });

  it("họ màu theo yêu cầu ở cả hai theme: Open hồng, In progress xanh dương, Waiting/Pending vàng cam, Resolved xanh lá, Closed xanh slate, Accepted teal, Rejected hồng", () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    const ranges: Record<StatusTone, [number, number]> = {
      open: [300, 345],
      inProgress: [205, 235],
      waiting: [35, 50],
      pending: [35, 50],
      resolved: [125, 155],
      closed: [200, 225],
      accepted: [165, 180],
      rejected: [330, 355],
    };
    for (const tone of TONES) {
      for (const theme of [light, dark]) {
        const value = hue(theme[STATUS_VAR[tone]]!);
        expect(value, `${tone} ${theme[STATUS_VAR[tone]]}`).toBeGreaterThanOrEqual(ranges[tone][0]);
        expect(value, `${tone} ${theme[STATUS_VAR[tone]]}`).toBeLessThanOrEqual(ranges[tone][1]);
      }
    }
  });

  it("Admin và Agent dùng chung một ánh xạ cho trạng thái xử lý", () => {
    expect(PROCESSING_ORDER.map((key) => PROCESSING_TONE[key])).toEqual(["open", "inProgress", "waiting", "resolved", "closed"]);
  });
});
