import { useState } from "react";
import {
  Layers,
  Activity,
  ShieldCheck,
  Signal,
  Wifi,
  BatteryFull,
  Bell,
  ChevronRight,
  ArrowLeft,
  CircleCheck,
  Radio,
  Send,
  RotateCcw,
  Check,
  X,
} from "lucide-react";
import claude from "../session-hub/assets/claude-desktop.png";
import codex from "../session-hub/assets/codex.png";
import gemini from "../session-hub/assets/gemini.png";
import cursor from "../session-hub/assets/cursor.png";
import robot from "./previews/bot0.png";
import type { WelcomeCopy } from "./WelcomePage";

export const providers = [
  { name: "Claude", icon: claude },
  { name: "Codex", icon: codex },
  { name: "Gemini", icon: gemini },
  { name: "Cursor", icon: cursor },
];
const agents = [providers[1]!, providers[0]!, providers[2]!];
const wave = Array.from({ length: 42 }, (_, i) => {
  const offset = i * 2.1;
  return (
    <path
      key={i}
      d={`M-20 ${63 + offset} C80 ${156 - offset},160 ${-40 + offset * 1.8},250 ${68 + offset * 0.35} S340 ${128 - offset},440 ${14 + offset}`}
    />
  );
});

export function MobileDemo({
  copy,
  tab,
  onTab,
}: {
  copy: WelcomeCopy["pocket"];
  tab: number;
  onTab: (index: number) => void;
}) {
  const [task, setTask] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [messages, setMessages] = useState<Record<number, string[]>>({});
  const [decision, setDecision] = useState(0);
  function show(index: number) {
    setTask(null);
    onTab(index);
  }
  function taskRow(index: number) {
    const agent = agents[index]!;
    return (
      <button
        key={index}
        className="p-row"
        data-task={index}
        onClick={() => {
          setTask(index);
          onTab(1);
        }}
      >
        <img src={agent.icon} alt="" />
        <span>
          <b>{copy.jobs[index]}</b>
          <small>
            {agent.name} · {copy.logs[index]?.[2]}
          </small>
        </span>
        {index === 2 ? (
          <CircleCheck />
        ) : (
          <i className="p-eq">
            <i />
            <i />
            <i />
            <i />
          </i>
        )}
      </button>
    );
  }
  function detail(index: number) {
    const agent = agents[index]!;
    return (
      <>
        <button className="p-back" onClick={() => show(1)}>
          <ArrowLeft />
          {copy.tabs[1]}
        </button>
        <h2>{copy.jobs[index]}</h2>
        <div className="p-who">
          <img src={agent.icon} alt="" />
          {agent.name} · {index === 2 ? copy.submitted : copy.active}
        </div>
        <h3>{copy.history}</h3>
        {copy.logs[index]?.map((line, i) => (
          <div className="p-event" key={i}>
            {i === 2 && index !== 2 ? <Radio /> : <CircleCheck />}
            <span>
              {line}
              <small>{`09:${37 + i * 2}`}</small>
            </span>
          </div>
        ))}
        <div className="p-messages">
          {messages[index]?.map((message, i) => (
            <p key={i}>{message}</p>
          ))}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = drafts[index]?.trim();
            if (!value) return;
            setMessages({ ...messages, [index]: [...(messages[index] ?? []), value] });
            setDrafts({ ...drafts, [index]: "" });
            const form = event.currentTarget;
            requestAnimationFrame(() => form.scrollIntoView({ block: "nearest" }));
          }}
        >
          <input
            maxLength={400}
            aria-label={copy.ask}
            placeholder={copy.ask}
            value={drafts[index] ?? ""}
            onChange={(event) => setDrafts({ ...drafts, [index]: event.target.value })}
          />
          <button title={copy.send} aria-label={copy.send}>
            <Send />
          </button>
        </form>
      </>
    );
  }
  return (
    <div className="mobileUI">
      <div className="p-clock">
        9:41
        <span>
          <Signal />
          <Wifi />
          <BatteryFull />
        </span>
      </div>
      <div className="p-top">
        <img src="/agentdesk.svg" alt="" />
        AgentDesk<small>{copy.demo}</small>
        <button aria-label={copy.tabs[2]} onClick={() => show(2)}>
          <Bell />
          {!decision && <i />}
        </button>
      </div>
      <div className="p-view" key={`${tab}-${task}`} data-page={tab}>
        {tab === 0 && (
          <>
            <div className="p-bay">
              <svg className="p-wave" viewBox="0 0 400 172" aria-hidden="true">
                <defs>
                  <linearGradient id="tide">
                    <stop stopColor="#9bafff" />
                    <stop offset=".48" stopColor="#64fff4" />
                    <stop offset="1" stopColor="#c7ff75" />
                  </linearGradient>
                </defs>
                <g stroke="url(#tide)" strokeWidth=".68" fill="none">
                  {wave}
                </g>
              </svg>
              <img alt="" src={robot} />
              <small>
                <i />
                {copy.live}
              </small>
              <h2>{copy.project}</h2>
              <div className="p-stats">
                {[2, 1, decision ? 0 : 1].map((count, i) => (
                  <button key={i} onClick={() => show(i === 2 ? 2 : 1)}>
                    <b>{count}</b>
                    {copy.counts[i]}
                  </button>
                ))}
              </div>
            </div>
            <button className="p-alert" onClick={() => show(2)}>
              {decision ? <CircleCheck /> : <ShieldCheck />}
              <span>
                <small>{decision ? copy.reviewed : copy.waiting}</small>
                <b>{copy.reviewTitle}</b>
              </span>
              <ChevronRight />
            </button>
            <div className="p-heading">
              <b>{copy.recent}</b>
              <button onClick={() => show(1)}>
                {copy.all}
                <ChevronRight />
              </button>
            </div>
            {agents.map((_, i) => taskRow(i))}
          </>
        )}
        {tab === 1 &&
          (task !== null ? (
            detail(task)
          ) : (
            <>
              <h2>{copy.tabs[1]}</h2>
              <h3>{copy.active} · 2</h3>
              {taskRow(0)}
              {taskRow(1)}
              <h3>{copy.submitted} · 1</h3>
              {taskRow(2)}
            </>
          ))}
        {tab === 2 && (
          <>
            <div className="p-shield">
              <ShieldCheck />
            </div>
            <small>
              {copy.reviewHint} · {copy.owner}
            </small>
            <h2>{copy.reviewTitle}</h2>
            <div className="p-compare">
              <small>{copy.before}</small>
              {copy.current}
            </div>
            <div className="p-compare proposed">
              <small>{copy.after}</small>
              {copy.proposed}
            </div>
            {decision ? (
              <>
                <div role="status" className="p-verdict">
                  {decision === 1 ? <CircleCheck /> : <X />}
                  {decision === 1 ? copy.approved : copy.rejected}
                </div>
                <button className="p-back" data-choice="0" onClick={() => setDecision(0)}>
                  <RotateCcw />
                  {copy.reset}
                </button>
              </>
            ) : (
              <div className="p-vote">
                <button data-choice="2" onClick={() => setDecision(2)}>
                  <X />
                  {copy.reject}
                </button>
                <button data-choice="1" onClick={() => setDecision(1)}>
                  <Check />
                  {copy.approve}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <div className="p-tabs">
        {[Layers, Activity, ShieldCheck].map((Icon, index) => (
          <button
            key={index}
            data-tab={index}
            aria-pressed={tab === index}
            onClick={() => show(index)}
          >
            <Icon />
            {copy.tabs[index]}
          </button>
        ))}
      </div>
    </div>
  );
}
