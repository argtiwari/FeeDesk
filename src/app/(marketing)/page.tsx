import Image from "next/image";
import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { plans } from "@/lib/pricing";
import {
  links,
  audience,
  available,
  planned,
  steps,
  faq,
} from "@/components/marketing/content";
import Register from "@/components/marketing/register";
import Pricing from "@/components/marketing/pricing";
import { Comparison } from "@/components/marketing/illustrations";
import Showcase from "@/components/marketing/showcase";
import Demo, { GetStarted } from "@/components/marketing/demo-link";

function Hero() {
  return (
    <section className="hero">
      <svg
        viewBox="0 0 1440 580"
        preserveAspectRatio="none"
        className="sweep"
        aria-hidden="true"
      >
        <path fill="#112975" d="M0 580C550 565 810 113 1440 0V580Z" />
        <path fill="#155eef" d="M0 580C630 535 936 132 1440 67V580Z" />
        <path fill="#1046dd" d="M260 580C775 517 1100 275 1440 247V580Z" />
      </svg>
      <div className="wrap hero-inner">
        <div className="pitch">
          <h1>
            <span>
              Who paid?
              <svg viewBox="0 0 66 76" aria-hidden="true">
                <path
                  d="M8 30 16 6M24 45 49 24M34 65 60 62"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="9"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <br />
            Who’s <em>due?</em>
          </h1>
          <p>
            Manage student fees, track pending payments and keep every
            collection organised from your phone.
          </p>
          <div className="hero-actions">
            <Demo>Try Live Demo</Demo>
            <a className="outline-cta" href="#pricing">
              Explore Pricing
            </a>
          </div>
          <div className="free-note">
            <Check strokeWidth={3} />
            Free plan for up to {plans[0].students} active students
          </div>
          <p className="fine">
            No installation or sign-up needed for the demo. Subscriptions coming
            soon.
          </p>
        </div>
        <Register />
      </div>
    </section>
  );
}
function Features() {
  return (
    <section id="features" tabIndex={-1} className="band features">
      <div className="wrap">
        <h2>Everything you need to manage student fees.</h2>
        <div className="feature-layout">
          {[available, planned].map((group, i) => (
            <div key={i}>
              <h3>{i ? "Coming soon" : "Available in demo"}</h3>
              {group.map(([Icon, name, body]) => (
                <div className="feature" key={name}>
                  <Icon />
                  <div>
                    <h4>{name}</h4>
                    <p>{body}</p>
                  </div>
                </div>
              ))}
              {i === 1 && (
                <figure className="reminder-example">
                  <figcaption>
                    Planned manual sharing · Sample message
                  </figcaption>
                  <p>
                    Hello, Aarav Singh has ₹500 remaining on this month’s fee of
                    ₹1,500. Please let us know if you have already paid.
                  </p>
                </figure>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
export default function Home() {
  return (
    <>
      <main id="content">
        <Hero />
        <section className="band notebook">
          <div className="wrap">
            <h2>Still managing fees in a notebook?</h2>
            <p className="intro">
              Move from handwritten registers and scattered records to one
              organised digital fee register.
            </p>
            <Comparison />
          </div>
        </section>
        <section className="band showcase">
          <div className="wrap">
            <h2>
              Your fee register, <span>in your pocket.</span>
            </h2>
            <Showcase />
            <Demo>Explore Live Demo</Demo>
          </div>
        </section>
        <Features />
        <section className="band teachers">
          <div className="wrap">
            <h2>Built for the way you teach.</h2>
            <ul>
              {audience.map(([Icon, name]) => (
                <li key={name}>
                  <Icon />
                  {name}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="band steps" id="how-it-works" tabIndex={-1}>
          <div className="wrap">
            <p className="kicker">How it works at launch</p>
            <h2>Get started in three simple steps.</h2>
            <ol>
              {steps.map(([name, body], i) => (
                <li key={name}>
                  <span>0{i + 1}</span>
                  <h3>{name}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ol>
            <Demo>Explore Live Demo</Demo>
          </div>
        </section>
        <Pricing />
        <section className="band questions" id="faq" tabIndex={-1}>
          <div className="wrap">
            <h2>Frequently asked questions</h2>
            {faq.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="band closing">
          <div className="wrap">
            <h2>
              Spend less time chasing fees.
              <br />
              <em>More time growing your institute.</em>
            </h2>
            <GetStarted />
            <Demo>Explore MyFeeDesk</Demo>
          </div>
        </section>
      </main>
      <footer>
        <div className="wrap">
          <div>
            <a className="word" href="#home">
              <Image
                src="/brand/wordmark-dark.svg"
                width={178}
                height={28}
                alt="MyFeeDesk"
              />
            </a>
            <p>Student fee management for Indian institutes.</p>
          </div>
          <nav aria-label="Footer">
            {links.map(([id, text]) => (
              <a href={"#" + id} key={id}>
                {text}
              </a>
            ))}
            <Link prefetch={false} href="/demo/">
              Live Demo
            </Link>
          </nav>
          <small>© {new Date().getFullYear()} MyFeeDesk</small>
        </div>
      </footer>
    </>
  );
}
