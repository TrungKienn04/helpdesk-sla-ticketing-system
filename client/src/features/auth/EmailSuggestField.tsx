import { type KeyboardEvent, type Ref, useId, useState } from "react";

import { Field } from "../../ui/primitives";
import { DEMO_ACCOUNTS } from "./demoAccounts";

interface EmailSuggestFieldProps {
  value: string;
  onChange: (value: string) => void;
  onPick: (value: string) => void;
  error: string | undefined;
  inputRef: Ref<HTMLInputElement>;
}

// Ô Email có danh sách gợi ý riêng (combobox/listbox) cho các email dùng thử.
// Dùng danh sách của app thay vì datalist để luôn hiện, kể cả khi trình duyệt đã lưu mật khẩu;
// autoComplete="off" để gợi ý mật khẩu đã lưu của trình duyệt không chen vào ô này.
export function EmailSuggestField({ value, onChange, onPick, error, inputRef }: EmailSuggestFieldProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const typed = value.trim().toLowerCase();
  const options = DEMO_ACCOUNTS.filter((account) => account.email !== typed && account.email.includes(typed));
  const expanded = open && options.length > 0;

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function pick(email: string) {
    close();
    onPick(email);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (options.length === 0) return;
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(event.key === "ArrowDown" ? 0 : options.length - 1);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
      return;
    }
    // Enter chỉ chọn gợi ý khi đã di chuyển tới một mục; ngược lại để form gửi như bình thường.
    if (event.key === "Enter" && expanded && active >= 0) {
      event.preventDefault();
      const option = options[active];
      if (option) pick(option.email);
    }
  }

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <Field
        id="email"
        label="Email"
        type="email"
        autoComplete="off"
        placeholder="name@company.com"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        error={error}
        inputRef={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
      />
      {expanded ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Email suggestions"
          className="absolute left-0 right-0 top-full mt-gutter-xs z-20 rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface shadow-sm overflow-hidden"
        >
          {options.map((account, index) => (
            <li
              key={account.role}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // mousedown (không phải click) để chọn trước khi ô Email mất focus.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(account.email);
              }}
              onMouseEnter={() => setActive(index)}
              className={`min-h-[44px] sm:min-h-[40px] px-gutter-md flex items-center cursor-pointer font-body text-body-md text-light-on-surface dark:text-dark-on-surface break-all ${
                index === active ? "bg-light-surface-secondary dark:bg-dark-surface-hover" : ""
              }`}
            >
              {account.email}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
