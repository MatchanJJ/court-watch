import { dinkhubs } from './dinkhubs';
import { dulaco } from './dulaco';
import { homecourt } from './homecourt';
import { picklebuddy } from './picklebuddy';
import { rezerv } from './rezerv';
import type { Reader } from './types';

/** Every reader Court Watch knows. Adding a platform: one reader file and one line here. */
export const readers: Reader[] = [homecourt, rezerv, dinkhubs, picklebuddy, dulaco];

export const readerFor = (url: URL) => readers.find((r) => r.matches(url));
export const readerById = (id: string) => readers.find((r) => r.id === id);
