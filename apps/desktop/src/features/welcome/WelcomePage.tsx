import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, ArrowUpRight, Github, Play, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { desktopResources, setDesktopLocale } from "../../i18n/i18n";
import { mountWelcomeMotion, scrollToChapter } from "./welcome-motion";
import { chapters, finale, modules, phoneChapter, type ModuleName } from "./tour";
import { OpeningCrew, OpeningSky } from "./OpeningSky";
import { WorkbenchDisplay } from "./WorkbenchDisplay";
import { MobileDemo, providers } from "./MobileDemo";
import "./welcome.css";
import "./mobile-demo.css";

const repository = "https://github.com/exploitationExplorers/AgentDesk";
const cast = ["Claude", "Codex", "Qwen", "Pi", "Antigravity", "DeepSeek", "Copilot"];
const number = (index: number) => String(index + 1).padStart(2, "0");
const standalone = import.meta.env.MODE === "welcome";
export type WelcomeCopy = typeof desktopResources.en.welcome;

export function WelcomePage() {
  const { i18n } = useTranslation("welcome");
  const locale = i18n.language === "en" ? "en" : "zh-CN";
  const copy = desktopResources[locale].welcome;
  const root = useRef<HTMLDivElement>(null);
  const install = useRef<HTMLDialogElement>(null);
  const [chapter, setChapter] = useState(0);
  const [selected, setSelected] = useState<ModuleName | null>(null);
  const [automatic, setAutomatic] = useState<ModuleName | null>(null);
  const [tab, setTab] = useState(0);
  const [replay, setReplay] = useState(0);
  const [paused, setPaused] = useState(false);
  const group = chapters[chapter - 1];
  const current = selected ?? automatic ?? group?.[0] ?? "dashboard";
  useEffect(() => {
    const previous = document.title;
    document.title = copy.title;
    return () => {
      document.title = previous;
    };
  }, [copy]);
  const requestedChapter = useRef<number | null>(null);
  useEffect(() => {
    const element = root.current!;
    if (standalone && location.hash === "#mobile") scrollToChapter(element, phoneChapter, true);
    return mountWelcomeMotion(element, (index, destination) => {
      // A module picked in the viewer must survive intermediate camera positions.
      if (requestedChapter.current === destination && index !== destination) return;
      requestedChapter.current = null;
      setChapter(index);
      setAutomatic(null);
      setSelected((value) => (value && chapters[index - 1]?.includes(value) ? value : null));
    });
  }, []);
  function go(index: number) {
    install.current?.close();
    if (index === 0 && chapter === finale) {
      setTab(0);
      setReplay((value) => value + 1);
    }
    scrollToChapter(root.current!, index);
  }
  function choose(name: ModuleName) {
    const target = chapters.findIndex((items) => items.includes(name)) + 1;
    setSelected(name);
    if (target !== chapter) {
      requestedChapter.current = target;
      setChapter(target);
      scrollToChapter(root.current!, target, true);
    }
  }
  const entry = standalone ? (
    <button className="pill primary workspace" onClick={() => install.current?.showModal()}>
      {copy.enterInstall}
      <ArrowRight />
    </button>
  ) : (
    <Link to="/" className="pill primary workspace">
      {copy.enter}
      <ArrowRight />
    </Link>
  );
  return (
    <div ref={root} data-welcome-scroll="" lang={locale} className="welcome-page">
      <div className="world">
        <OpeningSky />
        <header>
          <button className="brand" onClick={() => go(0)}>
            <img src="/agentdesk.svg" alt="" />
            AgentDesk
          </button>
          <nav>
            {[0, 1, 2, 3, 5, 6, 8].map((index) => (
              <button
                key={index}
                className={chapter === index ? "active" : ""}
                data-go={index}
                onClick={() => go(index)}
              >
                {copy.nav[index]}
              </button>
            ))}
            <a href={`${repository}#readme`} target="_blank" rel="noopener noreferrer">
              {copy.docs}
              <ArrowUpRight />
            </a>
          </nav>
          <div className="actions">
            <button
              className="language"
              onClick={() => void setDesktopLocale(locale === "en" ? "zh-CN" : "en")}
            >
              {copy.language}
            </button>
            <a
              className="github"
              href={repository}
              target="_blank"
              rel="noopener noreferrer"
              title={copy.github}
              aria-label={copy.github}
            >
              <Github />
            </a>
            {entry}
          </div>
        </header>
        <main>
          <section inert={chapter !== 0} aria-current={chapter === 0}>
            <div className="eyebrow">
              <i />
              {copy.label}
            </div>
            <h1>
              {copy.hero[0]}
              <span>{copy.hero[1]}</span>
            </h1>
            <p>{copy.hero[2]}</p>
            <div className="ctas">
              {entry}
              <button className="pill" onClick={() => go(1)}>
                <Play />
                {copy.tour}
              </button>
            </div>
            <div className="platforms">
              <span>{copy.connect}</span>
              {providers.map(({ name, icon }) => (
                <span key={name}>
                  <img src={icon} alt="" />
                  {name}
                </span>
              ))}
            </div>
          </section>
          {copy.scenes.map(([name, top, bottom, intro], i) => {
            const index = i + 1;
            const phone = index === phoneChapter;
            const steps = phone
              ? copy.pocket.tabs
              : chapters[i]?.map((item) => copy.modules[modules.indexOf(item)]);
            return (
              <section
                key={index}
                className={i % 2 === 0 ? "right" : ""}
                inert={chapter !== index}
                aria-current={chapter === index}
              >
                <div className="eyebrow">
                  <b>{number(index)}</b>
                  {name}
                </div>
                <h2>
                  {top}
                  <span>{bottom}</span>
                </h2>
                <p>{intro}</p>
                {index === finale ? (
                  <div className="ctas">
                    {entry}
                    <button className="pill" onClick={() => go(0)}>
                      {copy.again}
                    </button>
                  </div>
                ) : (
                  <div className="steps">
                    {steps?.map((label, step) => {
                      const item = chapters[i]?.[step];
                      const active = phone ? tab === step : current === item;
                      const auto = chapter === index && active && item && !selected;
                      return (
                        <button
                          key={step}
                          data-step={step}
                          aria-pressed={active}
                          className={`${active ? "active" : ""} ${auto ? "cycling" : ""}`}
                          style={{ animationPlayState: paused ? "paused" : "running" }}
                          onAnimationEnd={(event) => {
                            if (auto && event.animationName === "welcome-cycle" && group)
                              setAutomatic(group[(step + 1) % group.length]!);
                          }}
                          onClick={() => (item ? choose(item) : setTab(step))}
                        >
                          <small>{number(step)}</small>
                          <span>
                            {label}
                            <span className="detail">
                              <span>
                                {item
                                  ? copy.details[modules.indexOf(item)]
                                  : copy.pocket.descriptions[step]}
                              </span>
                            </span>
                          </span>
                          <ArrowRight />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </main>
        <div className="stage">
          <WorkbenchDisplay
            name={current}
            locale={locale}
            copy={copy}
            onSelect={choose}
            onZoom={setPaused}
            visible={chapter > 0 && chapter < phoneChapter}
          />
          <div
            className="phone"
            inert={chapter !== phoneChapter}
            style={{ pointerEvents: chapter === phoneChapter ? "auto" : "none" }}
          >
            <MobileDemo key={replay} copy={copy.pocket} tab={tab} onTab={setTab} />
          </div>
        </div>
        <OpeningCrew />
        <div className="hitboxes">
          {cast.map((name) => (
            <button key={name} hidden aria-label={`${copy.wave} · ${name}`} />
          ))}
        </div>
        <footer>
          <button
            className={`scroll ${chapter === finale ? "up" : ""}`}
            onClick={() => go((chapter + 1) % (finale + 1))}
          >
            <ArrowDown />
            {chapter === finale ? copy.back : `${copy.scroll} · ${copy.nav[chapter + 1]}`}
          </button>
          <div className="chapters">
            <b>{number(chapter)}</b>
            {copy.nav.map((label, index) => (
              <button
                key={index}
                data-go={index}
                aria-current={index === chapter ? "step" : undefined}
                title={label}
                aria-label={label}
                onClick={() => go(index)}
              />
            ))}
            <b>{number(finale)}</b>
          </div>
          <div className="transport">
            <button
              className="prev"
              title={copy.prev}
              aria-label={copy.prev}
              disabled={!chapter}
              onClick={() => go(chapter - 1)}
            >
              <ArrowRight />
            </button>
            <button
              className="next"
              title={copy.next}
              aria-label={copy.next}
              disabled={chapter === finale}
              onClick={() => go(chapter + 1)}
            >
              <ArrowRight />
            </button>
          </div>
        </footer>
      </div>
      <div aria-hidden="true" style={{ height: `${finale * 128}dvh` }} />
      {standalone && (
        <dialog
          ref={install}
          aria-label={copy.launch}
          onClick={(event) => {
            if (event.target === event.currentTarget) install.current?.close();
          }}
        >
          <div className="dialog-inner">
            <button
              className="close"
              aria-label={copy.close}
              onClick={() => install.current?.close()}
            >
              <X />
            </button>
            <img src="/agentdesk.svg" alt="" />
            <h3>{copy.launch}</h3>
            <p>{copy.intro}</p>
            <pre>
              <code>{"npm install -g chuxin-agentdesk\nagentdesk web"}</code>
            </pre>
            <button className="pill primary" onClick={() => go(1)}>
              {copy.demoLink}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
