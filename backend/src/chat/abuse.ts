import { withinOneEdit } from "../spelling.ts";

// Only normalize for matching. Preserve the original text for the model and chat.
const lookalikes: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b",
  "@": "a", "$": "s", "а": "a", "е": "e", "і": "i", "о": "o", "с": "c",
  "х": "x", "у": "y", "к": "k", "в": "b", "υ": "u", "α": "a", "ι": "i",
};

function fold(word: string) {
  return word.replace(/([a-z])\1+/g, "$1");
}

const words = new Set((
  "fuk fuking fck fkyou fcking fking fkin fuker fcker fckoff fckyou " +
  "mf mfer mofo wtf stfu kys " +
  "shit shite bullshit shitty shithead dipshit dumbass jackass asshat asshole arsehole " +
  "bitch bitches biatch bastards bastard cunt dick dickhead prick pussy cock cocksucker " +
  "whore slut wanker twat douchebag retard retarded idiot moron scumbag " +
  "nigger nigga faggot " +
  "bkl bklode bsdke bsdk bhosdike bhosdi bhosda bhosadike bhosadi bhosada " +
  "mkc tmkc tmkb bkc maderchod madarchod madarchot madharchod madarjat behenchod bhenchod " +
  "bhenchot behenchot benchod banchod bhanchod behnchod bahinchod behenkelode " +
  "chod chodu chutiya chutiye chutia chutiyapa chuti chut chutya " +
  "gandu gandoo gand gaandmarwa gandmare lodu loda lauda laude lode lawda " +
  "lawde lavda lavde lund landu harami haramkhor haramzada haramzade kamina kamine " +
  "kamini kameena kameene kameeni kutta kutte kutiya kameeney kutti randi randwa " +
  "saala saale suar chinal bhadwa bhadwe bhadva " +
  "jhaat jhatu bakchod bakchodi tatti bhosdk bhosdika bhosdiki ganduon " +
  "terimaka terimako teribhenki teribehnki teribehenki terimaki terimakichut terimakichu terimkichut terimakibhosdi teribehankichut " +
  "makichut behenkichut behankichut randikabacha randikebache " +
  "punda pundai thevidiya ommala lanjakodaka"
).split(/\s+/).map(fold));

// One insertion, deletion, substitution or adjacent swap. Limit approximate
// matching to distinctive stems so 'shot', 'duck', 'pitch' and names stay safe.
const stems = [
  "madarchod", "bhenchod", "behenchod", "chutiya", "chutiye", "bhosdike",
  "bhosadike", "haramzada", "motherfucker", "fucking", "asshole", "bastard",
  "dickhead", "bullshit", "shithead", "dumbass", "cocksucker",
].map(fold);

// Keep the first consonant for short Hindi insults. A blanket one-edit
// rule would also catch common cricket words and names like Pandya.
const hindiStems = [
  "रंडी", "रेंडी", "रन्डी", "लौड़ा", "लौड़े", "मादरचोद", "बहनचोद",
  "भोसड़ीके", "चूतिया", "चुतिया", "हरामखोर", "हरामजादा", "भड़वा",
].map(word => word.normalize("NFKD").replace(/\u093c/gu, ""));

function hindiAbuse(text: string) {
  if (/(?:र[ेैा]?ं[डद][िी]|र[ाेै]?न्[डद][ीि]|ल(?:[ोौ]|[वउ])[डर][ाेूु]|झां?टू|गां[डद]मार|भडु?व[ाे])/u.test(text)) return true;
  const parts = text.match(/[\u0900-\u097f]+/gu) ?? [];
  for (let i = 0; i < parts.length; i++) {
    let word = "";
    for (let j = i; j < parts.length; j++) {
      word += parts[j];
      if (word.length > 12) break;
      if (word.length >= 4 && hindiStems.some(stem =>
        word[0] === stem[0] && withinOneEdit(word, stem))) return true;
    }
  }
  return false;
}

function hinglishAbuse(word: string) {
  // Regional vowel and consonant changes, including d/r and v/w.
  if (/^r[aeio]?n[dt](?:i|y|ie|e)(?:ya|yan|yo|yon|ka|ke|ki|baj)?$/.test(word)) return true;
  if (/^l(?:au|ou|aw|av|o|u)[dr](?:a|e|u|ey|ya|on|o)$/.test(word)) return true;
  if (/^(?:bh?[ao]s[dr][ia]?(?:k[aei])?|bh?[ae]d[uvw]?[ae]|jh?at[uoi]|ch[uio]t[iy]+[aey]|g[ae]nd[uoy]|haram(?:i|khor|[zj]ad[ae]))$/.test(word)) return true;
  return /^(?:randi|rendi|lauda|laura|loda|lora|bhadwa|bhadva|harami|kamina|kamine|gandu|chutiya)(?:hai|he|ho|hu|sala|sale|ka|ke|ki)$/.test(word);
}

function blocked(word: string, single: boolean) {
  if (!single && word.length >= 6 && /^(?:mad|bhe|beh|chu|bho|haram)/.test(word)
      && stems.some(stem => withinOneEdit(word, stem))) return true;
  if (words.has(word) || hinglishAbuse(word)) return true;
  if (/fuck|motherfuk|be?he?ncho|madarcho|chutiy|bhosdi|bhosadi|gandmar|randike|dickhead|ashole/.test(word)) return true;
  if (/^(?:phuck|f[uoa]k|fuk(?:in|er|of|you)|fuq|fcuk|fukc|fack|fuxk|b[iy]t?ch|shyt|sht)$/.test(word)) return true;
  if (/^(?:ch[uio]t[iy]?[yae]|chu?t[iy]e|gand[uo]|b[ae]h?[ae]?nch[oau][dt]?|m[ao]d[ae]?rch[oau][dt]?|bh?o?sd[iy]?k?[ae]?)$/.test(word)) return true;
  return single && word.length >= 5 && word !== "ducking" && stems.some(stem => withinOneEdit(word, stem));
}

export function obviousAbuse(text: string) {
  const normalized = text.normalize("NFKD").toLowerCase()
    .replace(/[\p{Cf}\u0300-\u036f\u093c\ufe00-\ufe0f]/gu, "")
    .replace(/[0134578@$аеіосхуквυαι]/gu, char => lookalikes[char]);
  if (/\b(?:ass|sh!t|b!tch|d!ck|chut!ya)\b/.test(normalized)) return true;
  if (/\b(?:f[*#x]+k(?:er|ing|ers)|a[*#x]+hole|p[*#x]+sy|b[*#x]+ch|r[*#x]+ndi|g[*#x]+ndu|m[*#x]+c[h*#x]+[o*#x]*d|ch[*#x]+ya|b[*#x]+dke)\b/.test(normalized)) return true;
  if (hindiAbuse(normalized)) return true;
  if (/\b(?:r[*#x]+n[dt][iy]|l[auo*#x]+[rd*#x][aeu]|r[ae]n[*#x]+i)\b/.test(normalized)) return true;
  const hindi = normalized.replace(/[^\p{L}\p{M}]/gu, "");
  if (/(?:मादरचो[दत]|मदरचो[दत]|ब[ेै]?ह?[ेैि]?नचो[दत]|भ[ोौ]सड|च[ुू]त(?:ि?[यए]|ीय)|चूत|गां?ड[ूु]|गाण्डू|भडव[ाे]|लंड|ल[ौो]ड[ेाू]|हराम[ीजख]|कमी[नण][ाेी]|कुत्त[ेीा]|र[ंण]डी|तेरीमाँकी|तेरीमांकी|जानसेमारद[ूु]ं?गा|मरजा)/u.test(hindi)) return true;
  if (/(?:^|[^\p{L}\p{M}])साल[ेा](?![\p{L}\p{M}])/u.test(normalized)) return true;
  // Match the complete insult, leaving ordinary references to family alone.
  if (/(?:माँ|मां|मा)कीआ[ँं]?ख/u.test(hindi)) return true;
  if (/(?:^|[^a-z])m[\W_]*a+[\W_]*k[\W_]*(?:i+|ee+)[\W_]*a+[\W_]*n+[\W_]*k+[\W_]*h*(?![a-z])/u.test(normalized)) return true;
  const compact = normalized.replace(/[^a-z]/g, "");
  if (/kilyourself|kilurself|godie|i(?:wil|l)(?:kilyou|murderyou|rapeyou)|hopeyoudie|jansemardung[ai]|marjao|tumarja/.test(fold(compact))) return true;

  // Catch censored vowels and whole missing syllables.
  if (/\b(?:f[\W_x]+(?:c?k|king)|fu[\W_x]+k|b[\W_x]+tch|d[\W_x]+ck|c[\W_x]+nt|sh[\W_x]+t|ch[\W_x]+ti?y[ae]|m[\W_x]+d[ae]?rchod|bh?[ae\W_x]+nch[o\W_x]+d)\b/u.test(normalized)) return true;

  // Join bounded runs of fragments, including letters split by emoji or spaces.
  const tokens = normalized.match(/[a-z]+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    let joined = "";
    for (let j = i; j < tokens.length; j++) {
      joined += tokens[j];
      if (j > i && joined.length > 32) break;
      // MCC is the cricket club. Do not fold it into the abusive initials.
      if (joined === "mc" || joined === "bc" || blocked(fold(joined), i === j)) return true;
    }
  }
  return false;
}
