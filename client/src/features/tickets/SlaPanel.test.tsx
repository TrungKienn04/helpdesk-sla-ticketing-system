import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SlaCycle } from "../../api/types";
import { SlaPanel } from "./SlaPanel";

const cycle = (over: Partial<SlaCycle>): SlaCycle => ({ type: "FIRST_RESPONSE", status: "ACTIVE", targetMinutes: 60, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T10:00:00.000Z", completedAt: null, breachedAt: null, ...over });

describe("SlaPanel", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-05T09:30:00.000Z") }));
  afterEach(() => vi.useRealTimers());

  it("hiện thời gian còn lại từ dueAt thật, trạng thái từ server, và không hiện gì khi chưa có chu kỳ", () => {
    const { container, rerender } = render(<SlaPanel sla={[]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<SlaPanel sla={[cycle({}), cycle({ type: "RESOLUTION", targetMinutes: 480, dueAt: "2026-12-05T17:00:00.000Z" })]} />);
    expect(screen.getByText("30 min left (1 hr target)")).toBeInTheDocument();
    expect(screen.getByText("7 hr 30 min left (8 hr target)")).toBeInTheDocument();
    expect(screen.getAllByText("Active")).toHaveLength(2);
  });

  it("BREACHED với breachedAt null: hiện nhãn Breached và Overdue, không có dòng ngày Breached; có breachedAt thì hiện dòng đó", () => {
    const { rerender } = render(<SlaPanel sla={[cycle({ status: "BREACHED", dueAt: "2026-12-05T09:10:00.000Z", breachedAt: null })]} />);
    expect(screen.getByText("Breached")).toBeInTheDocument();
    expect(screen.getByText("Overdue by 20 min (1 hr target)")).toBeInTheDocument();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.queryByText("Breached", { selector: "dt" })).not.toBeInTheDocument();
    rerender(<SlaPanel sla={[cycle({ status: "BREACHED", dueAt: "2026-12-05T09:10:00.000Z", breachedAt: "2026-12-05T09:12:00.000Z" })]} />);
    expect(screen.getByText("Breached", { selector: "dt" })).toBeInTheDocument();
  });

  it("PAUSED quá dueAt vẫn hiện Paused, không chuyển Breached", () => {
    render(<SlaPanel sla={[cycle({ status: "PAUSED", dueAt: "2026-12-05T09:10:00.000Z" })]} />);
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.queryByText("Breached")).not.toBeInTheDocument();
    expect(screen.getByText(/^Paused while waiting/)).toBeInTheDocument();
  });

  it("quá hạn: Past due; đã hoàn tất đúng hạn: Met kèm thời gian đã dùng; trễ: Breached", () => {
    render(<SlaPanel sla={[cycle({ dueAt: "2026-12-05T09:10:00.000Z" }), cycle({ type: "RESOLUTION", status: "MET", targetMinutes: 480, completedAt: "2026-12-05T11:00:00.000Z", dueAt: "2026-12-05T17:00:00.000Z" })]} />);
    expect(screen.getByText("Past due by 20 min (1 hr target)")).toBeInTheDocument();
    expect(screen.getByText("2 hr / 8 hr")).toBeInTheDocument();
    expect(screen.getByText("Met")).toBeInTheDocument();
  });
});
