import { readFileSync } from 'node:fs';
import { asset } from '../paths.js';
import type { StepName } from '../types.js';

export interface Pattern { id: string; item: number; name: string; needs: StepName[]; definition: string; exception?: string; lookFor: string; verify: string }
const file = JSON.parse(readFileSync(asset('patterns.json'), 'utf8')) as { guidelines: string; authority: string; source: string; note: string; patterns: Pattern[] };
export const RULES = file;
export const PATTERNS = file.patterns;
export const patternById = (id: string) => PATTERNS.find((p) => p.id === id);
