export type Faq = {
  id: string;
  question: string;
  answer: string;
  keywords: string[];
};

/**
 * Sample DocSphere FAQ knowledge base. The chat route matches a user message
 * against these entries and, on a match, asks Gemini to answer from the stored
 * answer. Add or edit entries here to grow the assistant's internal knowledge.
 */
export const faqs: Faq[] = [
  {
    id: "book-appointment",
    question: "How do I book an appointment?",
    answer:
      "Open Find Specialists or a department page, choose a specialist, pick an available slot, and confirm the booking. The appointment then appears in your dashboard, where you can pay for it or cancel it while it is still pending.",
    keywords: [
      "book",
      "booking",
      "appointment",
      "slot",
      "schedule",
      "specialist",
      "doctor",
      "reserve",
    ],
  },
  {
    id: "cancel-appointment",
    question: "How do I cancel an appointment?",
    answer:
      "Go to your appointments in the dashboard and choose Cancel on a pending appointment. Cancelling is only possible while the appointment is still pending; once it is in progress or completed, please contact the hospital desk instead.",
    keywords: ["cancel", "appointment", "reschedule", "pending", "booking"],
  },
  {
    id: "pay-appointment",
    question: "How do I pay for an appointment?",
    answer:
      "Open the appointment in your dashboard and choose Pay. Payment is handled through the SSLCommerz checkout, and your payment history and receipts are available in the payments section.",
    keywords: [
      "pay",
      "payment",
      "appointment",
      "checkout",
      "sslcommerz",
      "card",
      "receipt",
      "history",
    ],
  },
  {
    id: "find-specialist",
    question: "How do I find the right specialist?",
    answer:
      "Use Find Specialists to browse doctors, or open a department to see who works there. Each specialist page shows their department, profile, and available slots so you can pick the right one and book.",
    keywords: [
      "find",
      "specialist",
      "doctor",
      "department",
      "search",
      "browse",
      "choose",
    ],
  },
  {
    id: "saved-specialist",
    question: "Can I save a specialist for later?",
    answer:
      "Yes. Use the save button on a specialist's card or profile and the doctor is kept in your saved specialists list, so you can book with them again later.",
    keywords: [
      "save",
      "saved",
      "specialist",
      "doctor",
      "favourite",
      "favorite",
      "later",
      "list",
    ],
  },
  {
    id: "create-account",
    question: "How do I create an account or sign in?",
    answer:
      "Use Register to create an account with your email and password, or continue with Google. After signing in, the dashboard, appointments, and the AI assistant become available.",
    keywords: [
      "account",
      "register",
      "signup",
      "sign",
      "login",
      "google",
      "password",
      "email",
    ],
  },
  {
    id: "payment-receipt",
    question: "Where can I see my payment history or receipt?",
    answer:
      "Your payments are listed in the payments section of the dashboard. Open a payment to see its receipt for a specific appointment.",
    keywords: [
      "payment",
      "history",
      "receipt",
      "invoice",
      "transaction",
      "paid",
    ],
  },
  {
    id: "payment-methods",
    question: "Which payment methods can I use?",
    answer:
      "Payment is completed on the SSLCommerz hosted checkout, which opens after you choose Pay. The methods shown there depend on our SSLCommerz store configuration and normally include debit or credit cards (Visa, Mastercard) and mobile banking wallets such as bKash, Nagad and Rocket. Amounts are charged in BDT.",
    keywords: [
      "pay",
      "payment",
      "method",
      "methods",
      "options",
      "card",
      "visa",
      "mastercard",
      "bkash",
      "nagad",
      "rocket",
      "mobile",
      "banking",
      "wallet",
      "sslcommerz",
      "online",
    ],
  },
  {
    id: "payment-security",
    question: "Is it safe to pay online?",
    answer:
      "Yes. You enter your card or wallet details on the SSLCommerz hosted checkout, so DocSphere never sees or stores them. After checkout, our server validates the transaction with SSLCommerz before marking your appointment as paid.",
    keywords: [
      "safe",
      "secure",
      "security",
      "trust",
      "card",
      "details",
      "payment",
      "gateway",
      "sslcommerz",
      "store",
    ],
  },
  {
    id: "payment-failed",
    question: "What happens if my payment fails or is cancelled?",
    answer:
      "Your appointment stays pending and unpaid, so nothing is lost. Open the appointment again and choose Pay to retry. If money was deducted but the appointment is still unpaid, check the payments section first and contact the hospital desk with your transaction ID.",
    keywords: [
      "payment",
      "pay",
      "fail",
      "failed",
      "failure",
      "cancel",
      "cancelled",
      "retry",
      "pending",
      "unpaid",
      "deducted",
      "stuck",
      "error",
    ],
  },
  {
    id: "assistant-limits",
    question: "Can the AI assistant diagnose my illness?",
    answer:
      "No. The AI health assistant gives general guidance only and cannot diagnose conditions or prescribe treatment. For a real diagnosis, book an appointment with a specialist, and for emergencies call local emergency services.",
    keywords: [
      "ai",
      "assistant",
      "diagnose",
      "diagnosis",
      "illness",
      "emergency",
      "substitute",
    ],
  },
];

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "can",
  "could",
  "do",
  "does",
  "for",
  "from",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "should",
  "the",
  "to",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "you",
  "your",
]);

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word));

const searchTerms = (faq: Faq): Set<string> =>
  new Set([...faq.keywords, ...tokenize(faq.question)]);

/**
 * Returns the FAQ whose keywords overlap the message the most, or null when
 * the overlap is too weak to count as a match. At least one matched term must
 * come from the FAQ's keyword list, so shared filler words alone never match.
 */
export function findFaqMatch(message: string): Faq | null {
  const words = new Set(tokenize(message));

  let bestMatch: Faq | null = null;
  let bestScore = 0;

  for (const faq of faqs) {
    const keywords = new Set(faq.keywords);
    let score = 0;
    let keywordHits = 0;

    for (const term of searchTerms(faq)) {
      if (words.has(term)) {
        score += 1;
        if (keywords.has(term)) {
          keywordHits += 1;
        }
      }
    }

    if (keywordHits > 0 && score > bestScore) {
      bestScore = score;
      bestMatch = faq;
    }
  }

  return bestScore >= 2 ? bestMatch : null;
}
