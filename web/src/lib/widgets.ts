import { LitElement, css, html } from 'lit';

class SummaryCard extends LitElement {
  static styles = css`
    :host {
      display: block;
    }
    article {
      height: 100%;
      box-sizing: border-box;
      background: #fff;
      border: 1px solid #dfe8e2;
      border-radius: 18px;
      padding: 1.25rem;
    }
  `;
  render() {
    return html`<article><slot></slot></article>`;
  }
}
class ChallengeCard extends LitElement {
  static styles = css`
    :host {
      display: block;
    }
    article {
      height: 100%;
      box-sizing: border-box;
      background: #fff;
      border: 1px solid #dfe8e2;
      border-radius: 18px;
      padding: 1.25rem;
      border-top: 3px solid #69a18b;
    }
  `;
  render() {
    return html`<article><slot></slot></article>`;
  }
}
class PartnerTile extends LitElement {
  static properties = { connected: { type: Boolean, reflect: true } };
  declare connected: boolean;
  static styles = css`
    :host {
      display: block;
    }
    article {
      background: #fff;
      border: 1px solid #dfe8e2;
      border-radius: 18px;
      padding: 1.25rem;
    }
    p {
      color: #4d665c;
      font-size: 0.9rem;
      font-weight: 650;
      margin: 0 0 0.65rem;
    }
    :host([connected]) p {
      color: #146450;
    }
  `;
  render() {
    return html`<article>
      <p>${this.connected ? 'Connected' : 'Disconnected'}</p>
      <slot></slot>
    </article>`;
  }
}
class HabitTrend extends LitElement {
  static properties = { pattern: { type: String } };
  declare pattern: string;
  static styles = css`
    :host {
      display: block;
    }
    div {
      display: flex;
      gap: 0.4rem;
    }
    i {
      background: #e7eeea;
      border: 1px solid #dfe8e2;
      border-radius: 5px;
      height: 12px;
      flex: 1;
    }
    i.done {
      background: #408771;
      border-color: #408771;
    }
  `;
  render() {
    return html`<div aria-hidden="true">
      ${[...(this.pattern ?? '')].map((mark) => html`<i class=${mark === '1' ? 'done' : ''}></i>`)}
    </div>`;
  }
}
for (const [name, component] of [
  ['hl-summary', SummaryCard],
  ['hl-challenge', ChallengeCard],
  ['hl-partner', PartnerTile],
  ['hl-trend', HabitTrend],
] as const) {
  if (!customElements.get(name)) customElements.define(name, component);
}
