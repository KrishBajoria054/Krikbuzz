import assert from "node:assert/strict";
import { test } from "node:test";
import { obviousAbuse } from "../dist/chat/abuse.js";

test("block profanity, slurs, abusive shorthand and threats across scripts", () => {
  for (const text of [
    "Maa ki ankh", "maaki aankh", "m@@ k1 a.n.k.h", "माँ की आँख", "BC", "m.c.", "BKL", "bsdk", "teri maa ki", "gandu", "Chutiyapa",
    "tu behen chod", "saale kamine", "bhadwe", "haramzaade", "r@ndi", "l@ude",
    "मादर चोद", "भोसड़ी के", "चु ति या", "बहनचोद", "गांडू", "कुत्ते", "हरामी",
    "तुम्हें जान से मार दूंगा", "jaan se maar dungi", "kill urself", "I'll kill you",
    "YOU IDIOT", "you piece of shit", "asshole", "go die", "stfu", "KYS", "n1gger",
  ]) assert.equal(obviousAbuse(text), true, text);
});

test("block camouflage, short misspellings and one-edit variants of longer insults", () => {
  for (const text of [
    "f u c k", "f**k", "f@ck", "F_U_C_K", "fuuuckkk", "fuсk", "f\u200buck", "ｆｕｃｋ",
    "fu🔥ck", "fúck", "fcuk", "phuck", "S H 1 T", "sh!t", "b*tch", "b!tch", "a$$hole",
    "M@D@RCH0D", "m a d a r c h o d", "bh**nchod", "bhench0ddd", "bhenchdo",
    "f**ker", "a**hole", "bh*nch*d", "bhench*d", "b**ch", "r*ndi", "m**c**d", "g*ndu", "ch*tiya", "chutiyaa", "chutxya", "chutya", "chutziya", "chutiay", "b.h.o.s.d.k",
    "ब ह न चो द", "भोसड़ीके", "g@@nduuu", "youmotherfucker", "tumchutiyeho",
  ]) assert.equal(obviousAbuse(text), true, text);
});

test("allow ordinary cricket criticism, player names, abbreviations and scoring", () => {
  for (const text of [
    "What a killer yorker!", "Maa ki favourite team India hai", "India will win", "What a shot", "Duck! Ducking the bouncer",
    "That was a terrible over", "Tough pitch for batting", "A whole over for just 1 run",
    "Class act, classic cover drive", "Hardik Pandya, Buttler and Rishabh Pant",
    "Quinton de Kock", "Ben Stokes", "BCCI and MCC", "MCG", "Pakistan need 6 off 3",
    "Kya shot tha bhai!", "Chhakka maar", "Bhai ye kya ganda shot tha", "Gandhi",
    "क्या शॉट है भाई!", "इस साल अच्छा खेले", "🔥🔥", "6️⃣", "as good as it gets",
    "The pitch is slow", "What a catch!", "Shot " + "a".repeat(490),
  ]) assert.equal(obviousAbuse(text), false, text);
});

test("Hindi and Hinglish variants, masking, and split spelling", () => {
  for (const text of [
    "Rendi", "Kiya laura ho rha h", "r.e.n.d.i", "R3ND1", "reeendii",
    "r*ndi", "r@ndy", "randiya", "L A U R A", "l0ra", "l*uda", "lawra",
    "लौरा", "लौड़ा", "रेंडी", "रं डी", "भड़वा", "behen chdo", "chut iya",
  ]) assert.equal(obviousAbuse(text), true, text);
  for (const text of [
    "Bhai gaali ruk kiu nhi raha", "Kiya ho rha h", "Hardik Pandya", "Rohit ready hai",
    "Rinku Singh", "Bhai run de", "क्या खेल रहे हो", "लड़का अच्छा खेला", "कोहली ने चौका मारा",
  ]) assert.equal(obviousAbuse(text), false, text);
});
