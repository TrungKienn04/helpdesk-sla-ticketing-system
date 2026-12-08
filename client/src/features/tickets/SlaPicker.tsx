import { useCallback, useEffect, useId, useRef, useState } from "react";

import { getSlaOptions } from "../../api/endpoints/tickets";
import { ApiError, isIgnorable } from "../../api/errors";
import { PRIORITIES, type Priority, type SlaOption, type SlaOptions } from "../../api/types";
import { formatDuration, formatPercent } from "../../lib/format";
import { PRIORITY_LABEL } from "../../lib/labels";
import { Banner, Icon } from "../../ui/primitives";

// Cặp SLA đã được người dùng xác nhận bằng Apply. Chỉ số phút và phần trăm lúc Apply, không dựng lại theo policy hiện hành.
export interface AppliedSla {
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  firstResponsePercent: number;
  resolutionPercent: number;
}

type Goal = "fr" | "res";
const DEFAULT_INDEX = 20; // chỉ số của mức 0% trong 41 mức (−20 … +20).

interface Group {
  index: number;
  hours: string;
  minutes: string;
  error: string;
  // Đã gõ nhưng chưa được kiểm với bộ lựa chọn hiện hành.
  dirty: boolean;
}

const listFor = (set: SlaOptions, goal: Goal): SlaOption[] => (goal === "fr" ? set.options.firstResponseMinutes : set.options.resolutionMinutes);
const defaultsFor = (set: SlaOptions, goal: Goal): number => (goal === "fr" ? set.defaults.firstResponseTargetMinutes : set.defaults.resolutionTargetMinutes);

// Chữ ký của bộ lựa chọn: đổi giá trị mặc định hoặc bất kỳ mức nào là bộ khác.
const signature = (set: SlaOptions): string =>
  [set.priority, set.defaults.firstResponseTargetMinutes, set.defaults.resolutionTargetMinutes, ...set.options.firstResponseMinutes.map((o) => o.targetMinutes), "|", ...set.options.resolutionMinutes.map((o) => o.targetMinutes)].join(",");

function groupAt(set: SlaOptions, goal: Goal, index: number): Group {
  const minutes = listFor(set, goal)[index]?.targetMinutes ?? 0;
  return { index, hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60), error: "", dirty: false };
}

const initialGroup = (set: SlaOptions, goal: Goal): Group => groupAt(set, goal, DEFAULT_INDEX);

// Mức khớp đúng số phút; nhiều mức cùng số phút thì giữ vị trí hiện tại nếu còn khớp, không thì chọn mức gần 0% nhất.
function indexForMinutes(list: SlaOption[], minutes: number, current: number): number | null {
  if (list[current]?.targetMinutes === minutes) return current;
  let best: number | null = null;
  list.forEach((option, index) => {
    if (option.targetMinutes !== minutes) return;
    if (best === null || Math.abs(option.adjustmentPercent) < Math.abs(list[best]!.adjustmentPercent)) best = index;
  });
  return best;
}

// Hai giá trị hợp lệ gần nhất (dưới và trên) để gợi ý khi số phút gõ vào không khớp mức nào.
function nearestValid(list: SlaOption[], minutes: number): string {
  const values = [...new Set(list.map((o) => o.targetMinutes))].sort((a, b) => a - b);
  const below = [...values].reverse().find((value) => value < minutes);
  const above = values.find((value) => value > minutes);
  const parts = [below, above].filter((value): value is number => value !== undefined).map(formatDuration);
  return parts.join(" or ");
}

function parseDigits(text: string): number | null {
  if (text === "") return 0;
  return /^\d+$/.test(text) ? Number(text) : null;
}

interface Props {
  value: AppliedSla | null;
  onApply: (applied: AppliedSla) => void;
  // Đổi giá trị (key tăng) để buộc tải lại lựa chọn của Priority này ở 0% (sau SLA_OPTION_INVALID).
  reload: { key: number; priority: Priority } | null;
  priorityError?: string | undefined;
  disabled?: boolean;
}

type LoadState = "idle" | "loading" | "ready" | "error";

export function PrioritySlaField({ value, onApply, reload, priorityError, disabled }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Priority | null>(value?.priority ?? null);
  const [displayed, setDisplayed] = useState<SlaOptions | null>(null);
  const [state, setState] = useState<LoadState>("idle");
  const [loadError, setLoadError] = useState("");
  const [fr, setFr] = useState<Group | null>(null);
  const [res, setRes] = useState<Group | null>(null);
  const [staleBanner, setStaleBanner] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  // Bản sao đồng bộ của state để các tác vụ bất đồng bộ (blur, Enter, Apply) luôn đọc đúng bộ đang hiển thị.
  const displayedRef = useRef<SlaOptions | null>(null);
  const groupsRef = useRef<{ fr: Group | null; res: Group | null }>({ fr: null, res: null });
  const draftRef = useRef<Priority | null>(value?.priority ?? null);
  // Các kiểm tra (blur, Enter, Apply) chạy lần lượt: Apply luôn đợi blur trước đó xong rồi mới áp dụng.
  const chain = useRef<Promise<void>>(Promise.resolve());
  // Tăng mỗi lần bộ lựa chọn hiển thị được thay: Apply đã bấm trước khi bộ đổi không được áp lên bộ mới chưa ai xem.
  const shownVersion = useRef(0);
  const requestId = useRef(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const putGroup = useCallback((goal: Goal, next: Group) => {
    groupsRef.current[goal] = next;
    if (goal === "fr") setFr(next);
    else setRes(next);
  }, []);

  const showSet = useCallback(
    (set: SlaOptions) => {
      displayedRef.current = set;
      shownVersion.current += 1;
      setDisplayed(set);
      putGroup("fr", initialGroup(set, "fr"));
      putGroup("res", initialGroup(set, "res"));
    },
    [putGroup],
  );

  const setDraftPriority = useCallback((priority: Priority | null) => {
    draftRef.current = priority;
    setDraft(priority);
  }, []);

  // Tải bộ lựa chọn của một Priority. Response muộn của lần gọi cũ bị bỏ.
  const load = useCallback(
    async (priority: Priority, options?: { stale?: boolean }): Promise<SlaOptions | null> => {
      const id = ++requestId.current;
      setState("loading");
      setLoadError("");
      try {
        const result = await getSlaOptions(priority);
        if (id !== requestId.current) return null;
        setState("ready");
        if (options?.stale) setStaleBanner(true);
        showSet(result.data);
        return result.data;
      } catch (error) {
        if (id !== requestId.current || isIgnorable(error)) return null;
        setState("error");
        displayedRef.current = null;
        setDisplayed(null);
        setLoadError(error instanceof ApiError && error.status === 404 ? "No SLA is configured for this priority yet." : "Couldn't load SLA choices for this priority. Your other answers are kept.");
        return null;
      }
    },
    [showSet],
  );

  // Hủy kết quả đang chờ khi rời trang.
  useEffect(
    () => () => {
      requestId.current += 1;
    },
    [],
  );

  // Sau SLA_OPTION_INVALID: tải lại lựa chọn của Priority đã chọn và đưa về 0%.
  useEffect(() => {
    if (!reload) return;
    setDraftPriority(reload.priority);
    void load(reload.priority);
  }, [reload, load, setDraftPriority]);

  const closePopover = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setStaleBanner(false);
    setCheckError("");
    requestId.current += 1; // bỏ kết quả kiểm đang chờ
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  function openPopover() {
    if (disabled) return;
    setOpen(true);
    setStaleBanner(false);
    const priority = value?.priority ?? draft;
    setDraftPriority(priority);
    if (priority && (!displayed || displayed.priority !== priority) && state !== "loading") void load(priority);
  }

  useEffect(() => {
    if (!open) return;
    popRef.current?.focus({ preventScroll: true });
    // Popover mở ở cuối form có thể nằm dưới khung nhìn: kéo vào vừa đủ.
    popRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  // Escape đóng và trả focus; chạm ra ngoài đóng như Cancel.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closePopover(true);
      }
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!popRef.current?.contains(target) && !triggerRef.current?.contains(target)) closePopover(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, closePopover]);

  function choosePriority(priority: Priority) {
    setDraftPriority(priority);
    setStaleBanner(false);
    setCheckError("");
    void load(priority);
  }

  function onRadioKey(event: React.KeyboardEvent, priority: Priority) {
    const index = PRIORITIES.indexOf(priority);
    let next: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % PRIORITIES.length;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index + PRIORITIES.length - 1) % PRIORITIES.length;
    if (next === null) return;
    event.preventDefault();
    const target = PRIORITIES[next]!;
    choosePriority(target);
    document.getElementById(`${uid}-pr-${target}`)?.focus();
  }

  function slide(goal: Goal, index: number) {
    const set = displayedRef.current;
    if (!set) return;
    putGroup(goal, groupAt(set, goal, index));
  }

  function typed(goal: Goal, field: "hours" | "minutes", text: string) {
    const group = groupsRef.current[goal];
    if (!group) return;
    putGroup(goal, { ...group, [field]: text.replace(/\D/g, ""), error: "", dirty: true });
  }

  // Chỉ đồng bộ với mức có đúng số phút đó, theo bộ đang hiển thị. Trả về chỉ số mức hợp lệ, hoặc null khi không khớp mức nào.
  function commit(goal: Goal): number | null {
    const set = displayedRef.current;
    const group = groupsRef.current[goal];
    if (!set || !group) return null;
    const hours = parseDigits(group.hours);
    const minutes = parseDigits(group.minutes);
    const list = listFor(set, goal);
    const total = hours === null || minutes === null ? null : hours * 60 + minutes;
    const index = total === null || total <= 0 ? null : indexForMinutes(list, total, group.index);
    if (index === null) {
      const hint = total && total > 0 ? nearestValid(list, total) : "";
      putGroup(goal, { ...group, error: hint ? `That time isn't one of the steps. Closest valid times: ${hint}.` : "Enter a time that matches one of the steps.", dirty: false });
      return null;
    }
    putGroup(goal, { ...group, index, error: "", dirty: false });
    return index;
  }

  // Đọc lại policy và so với bộ đang hiển thị. Nếu đã đổi: hiện bộ mới ở 0%, bỏ số phút đã gõ, giữ popover mở.
  async function refresh(): Promise<"same" | "changed" | "aborted"> {
    const priority = draftRef.current;
    const shown = displayedRef.current;
    if (!priority || !shown) return "aborted";
    const id = requestId.current;
    try {
      const fresh = (await getSlaOptions(priority)).data;
      if (id !== requestId.current) return "aborted";
      setCheckError("");
      if (signature(fresh) !== signature(shown)) {
        setStaleBanner(true);
        showSet(fresh);
        return "changed";
      }
      return "same";
    } catch (error) {
      if (id !== requestId.current || isIgnorable(error)) return "aborted";
      setCheckError("Couldn't confirm the SLA choices. Your other answers are kept. Try again.");
      return "aborted";
    }
  }

  function enqueue(job: () => Promise<void>): Promise<void> {
    const next = chain.current.then(job, job);
    chain.current = next.catch(() => undefined);
    return next;
  }

  // Blur hoặc Enter trên ô giờ/phút: kiểm với policy hiện hành rồi mới đồng bộ slider.
  function verifyTyped(goal: Goal) {
    void enqueue(async () => {
      if (!groupsRef.current[goal]?.dirty) return;
      if ((await refresh()) !== "same") return;
      commit(goal);
    });
  }

  function apply() {
    if (!draftRef.current || checking) return;
    setChecking(true);
    const clickedAt = shownVersion.current;
    void enqueue(async () => {
      try {
        if (shownVersion.current !== clickedAt) return; // bộ đã đổi sau khi bấm (vd. do blur): phải xem lại rồi bấm Apply lần nữa
        if ((await refresh()) !== "same") return;
        const frIndex = commit("fr");
        const resIndex = commit("res");
        const set = displayedRef.current;
        const priority = draftRef.current;
        if (frIndex === null || resIndex === null || !set || !priority) return;
        const frOption = listFor(set, "fr")[frIndex]!;
        const resOption = listFor(set, "res")[resIndex]!;
        onApply({
          priority,
          firstResponseTargetMinutes: frOption.targetMinutes,
          resolutionTargetMinutes: resOption.targetMinutes,
          firstResponsePercent: frOption.adjustmentPercent,
          resolutionPercent: resOption.adjustmentPercent,
        });
        closePopover(true);
      } finally {
        setChecking(false);
      }
    });
  }

  const summary = value
    ? `First response ${formatDuration(value.firstResponseTargetMinutes)} (${formatPercent(value.firstResponsePercent)}) · Resolution ${formatDuration(value.resolutionTargetMinutes)} (${formatPercent(value.resolutionPercent)})`
    : "";

  return (
    <div className="flex flex-col gap-gutter-xs relative" id={`${uid}-field`}>
      <label id={`${uid}-label`} htmlFor={`${uid}-trigger`} className="font-label text-label-md font-semibold">
        Priority <span aria-hidden="true" className="text-light-on-status-danger dark:text-dark-on-status-danger">*</span>
      </label>
      <div className="relative w-full sm:w-[400px]">
      <button
        ref={triggerRef}
        id={`${uid}-trigger`}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${uid}-pop`}
        aria-describedby={[priorityError ? `${uid}-error` : "", value ? `${uid}-summary` : ""].filter(Boolean).join(" ") || undefined}
        aria-invalid={priorityError ? true : undefined}
        onClick={() => (open ? closePopover(false) : openPopover())}
        className="h-[44px] sm:h-[40px] px-gutter-md rounded-sm border text-body-md w-full flex items-center justify-between gap-gutter-sm bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input hover:border-light-outline-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring"
      >
        <span className={value ? "" : "text-light-on-surface-muted dark:text-dark-on-surface-muted"}>{value ? PRIORITY_LABEL[value.priority] : "Select priority"}</span>
        <Icon name="expand_more" className="text-[20px]" />
      </button>
      {open ? (
        <div
          ref={popRef}
          id={`${uid}-pop`}
          role="dialog"
          aria-modal="false"
          aria-labelledby={`${uid}-pop-title`}
          tabIndex={-1}
          className="absolute z-40 top-[calc(100%+6px)] right-0 w-[400px] max-w-[calc(100vw-32px)] bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md shadow-lg p-gutter-lg flex flex-col gap-gutter-lg focus:outline-none"
        >
          <div className="flex flex-col gap-gutter-sm">
            <h3 id={`${uid}-pop-title`} className="font-title text-panel-title">
              Priority
            </h3>
            <div role="radiogroup" aria-labelledby={`${uid}-pop-title`} className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm">
              {PRIORITIES.map((priority) => (
                <button
                  key={priority}
                  id={`${uid}-pr-${priority}`}
                  type="button"
                  role="radio"
                  aria-checked={draft === priority}
                  tabIndex={draft === priority || (!draft && priority === "LOW") ? 0 : -1}
                  onClick={() => choosePriority(priority)}
                  onKeyDown={(event) => onRadioKey(event, priority)}
                  className={`min-h-[40px] px-gutter-md rounded-sm border font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring ${draft === priority ? "bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected border-light-primary dark:border-dark-link" : "border-light-outline dark:border-dark-outline hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover"}`}
                >
                  {PRIORITY_LABEL[priority]}
                </button>
              ))}
            </div>
          </div>

          {draft ? (
            <div className="flex flex-col gap-gutter-md" aria-live="polite">
              <div>
                <h3 className="font-title text-panel-title">Proposed SLA</h3>
                <p className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
                  Drag a slider (−20% to +20%, 1% steps) or type hours and minutes. Only a time that matches a step can be applied.
                </p>
              </div>
              {staleBanner ? (
                <Banner tone="warning">The SLA choices changed while this panel was open. The new choices are shown at Default (0%). Choose again, then select Apply.</Banner>
              ) : null}
              {state === "loading" ? (
                <p role="status" className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
                  Loading SLA choices…
                </p>
              ) : null}
              {checkError ? <Banner tone="danger">{checkError}</Banner> : null}
              {state === "error" ? (
                <div className="flex flex-wrap items-center gap-gutter-md">
                  <Banner tone="danger">{loadError}</Banner>
                  <button type="button" onClick={() => void load(draft)} className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
                    Try again
                  </button>
                </div>
              ) : null}
              {state === "ready" && displayed && fr && res ? (
                <div className="flex flex-col gap-gutter-lg">
                  {(["fr", "res"] as const).map((goal) => {
                    const group = goal === "fr" ? fr : res;
                    const list = listFor(displayed, goal);
                    const option = list[group.index]!;
                    const name = goal === "fr" ? "First response" : "Resolution";
                    return (
                      <div key={goal} role="group" aria-label={name} className="flex flex-col gap-gutter-sm">
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <label htmlFor={`${uid}-${goal}-range`} className="font-label text-label-md font-semibold">
                            {name}
                          </label>
                          <span className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">Default: {formatDuration(defaultsFor(displayed, goal))}</span>
                        </div>
                        <input
                          id={`${uid}-${goal}-range`}
                          type="range"
                          min={0}
                          max={list.length - 1}
                          step={1}
                          value={group.index}
                          aria-describedby={`${uid}-${goal}-tm-error`}
                          aria-valuetext={`${formatPercent(option.adjustmentPercent)}, ${formatDuration(option.targetMinutes)}`}
                          onChange={(event) => slide(goal, Number(event.target.value))}
                          className="w-full accent-light-primary dark:accent-dark-link"
                        />
                        <div className="flex justify-between font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted" aria-hidden="true">
                          <span>−20%</span>
                          <span>Default</span>
                          <span>+20%</span>
                        </div>
                        <div className="flex flex-wrap items-end gap-gutter-md">
                          {(["hours", "minutes"] as const).map((field) => (
                            <div key={field} className="flex flex-col gap-gutter-xs w-[88px]">
                              <label htmlFor={`${uid}-${goal}-${field}`} className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
                                {field === "hours" ? "Hours" : "Minutes"}
                              </label>
                              <input
                                id={`${uid}-${goal}-${field}`}
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                spellCheck={false}
                                maxLength={field === "hours" ? 4 : 3}
                                value={group[field]}
                                aria-invalid={group.error ? true : undefined}
                                aria-describedby={`${uid}-${goal}-tm-error`}
                                onChange={(event) => typed(goal, field, event.target.value)}
                                onBlur={() => verifyTyped(goal)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    verifyTyped(goal);
                                  }
                                }}
                                className="h-[40px] px-gutter-md rounded-sm border text-body-md tabular-nums bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input"
                              />
                            </div>
                          ))}
                          <span className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-sm bg-light-status-info dark:bg-dark-status-info text-light-on-status-info dark:text-dark-on-status-info font-badge text-badge" aria-live="polite">
                            {formatPercent(option.adjustmentPercent)}
                          </span>
                        </div>
                        <span id={`${uid}-${goal}-tm-error`} role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
                          {group.error}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex justify-end gap-gutter-sm">
            <button type="button" onClick={() => closePopover(true)} className="min-h-[40px] px-gutter-lg rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
              Cancel
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={!draft || state !== "ready" || checking || !!fr?.error || !!res?.error}
              className="min-h-[40px] px-gutter-lg rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover dark:hover:bg-dark-primary-hover disabled:opacity-60 font-button text-button-primary"
            >
              {checking ? "Checking…" : "Apply"}
            </button>
          </div>
        </div>
      ) : null}
      </div>
      {value ? (
        <p id={`${uid}-summary`} className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted tabular-nums">
          {summary}
        </p>
      ) : null}
      {priorityError ? (
        <span id={`${uid}-error`} role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
          {priorityError}
        </span>
      ) : null}

    </div>
  );
}
