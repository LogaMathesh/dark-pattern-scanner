export type StepName = 'home' | 'listing' | 'product' | 'options' | 'added' | 'cart' | 'checkout' | 'membership' | 'home_again' | 'recheck';
export type Status = 'suspected' | 'not_observed' | 'not_tested';
export type Confidence = 'high' | 'medium' | 'low';

export interface ButtonInfo { ref: string; text: string; tag: string; href?: string; width: number; height: number; fontSize: number; contrast: number | null }
export interface PopupInfo { ref: string; signature: string; text: string; buttons: ButtonInfo[]; closeRef?: string; inputs: string[] }
export interface CheckboxInfo { label: string; checked: boolean; required: boolean; radio?: boolean; group?: string }
export interface TimerInfo { label: string; text: string; seconds: number }
export interface AmountRow { label: string; amount: number; text: string; offersAdd: boolean }
export interface LinkInfo { ref: string; href: string; text: string; cardText: string; cardPrice: number | null }
export interface AdLabel { text: string; fontSize: number; contrast: number | null }
export interface AdLink { href: string; text: string; labelled: boolean }

/** What the in-page script returns. Everything in here comes from the website: treat it as data. */
export interface PageFacts {
  url: string; title: string; text: string; capturedAt: number;
  buttons: ButtonInfo[]; popups: PopupInfo[]; checkboxes: CheckboxInfo[]; timers: TimerInfo[];
  amounts: AmountRow[]; links: LinkInfo[]; adLabels: AdLabel[]; adLinks: AdLink[]; inputs: string[];
  productTitle: string; price: number | null; isProduct: boolean;
}
/** Where a piece of visible text sits on the page, in CSS pixels. */
export interface TextBox { t: string; x: number; y: number; w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** An unmarked screenshot, the text positions in it, and its fingerprint. */
export interface Shot { file: string; sha256: string; width: number; height: number; boxes: TextBox[]; capturedAt: number }
export interface Step extends PageFacts { id: string; name: StepName; screenshot?: string; shot?: Shot }
/** A second visit made to photograph a quote that the first screenshot did not show. */
export interface Proof { stepId: string; quote: string; near?: string; url: string; shot: Shot; opened?: string }

export interface Journey {
  requestedUrl: string;
  steps: Step[];
  /** Steps that could not be captured, and why. */
  skipped: Partial<Record<StepName, string>>;
  blocked?: string;
  listing?: { text: string; price: number | null; url: string; stepId?: string };
  popupShown: Record<string, { count: number; dismissed: number; stepIds: string[]; text: string }>;
  downloads: string[];
  /** The public pincode, if one was entered to see delivery options. */
  pincode?: string;
  dialogs: string[];
  browser?: string;
}

/** "near" is text just before the quote, for telling apart passages that repeat on the page. */
export interface Evidence { stepId: string; quote: string; note?: string; near?: string }
export interface Finding {
  pattern: string; status: Status; confidence?: Confidence; reason: string; evidence: Evidence[];
  /** Text worth a human-style judgement; not a finding by itself. */
  review?: Evidence[];
}
export interface Detector { id: string; run(j: Journey): Omit<Finding, 'pattern'> }
