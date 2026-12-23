import { plans } from "@/lib/pricing";
import {
  BookOpen,
  School,
  Goal,
  Monitor,
  Music,
  GraduationCap,
  Users,
  Wallet,
  Clock3,
  ChartColumn,
  MessageCircle,
  CalendarDays,
  ReceiptText,
  UserRoundCog,
} from "lucide-react";

export const links = [
  ["features", "Features"],
  ["how-it-works", "How it works"],
  ["pricing", "Pricing"],
  ["faq", "FAQ"],
];
export const audience = [
  [BookOpen, "Coaching Centres"],
  [School, "Schools"],
  [Goal, "Sports Academies"],
  [Monitor, "Computer Institutes"],
  [Music, "Dance and Music Classes"],
  [GraduationCap, "Private Tutors"],
] as const;
export const available = [
  [
    Users,
    "Student Management",
    "Find students by name, ID or mobile and filter by batch.",
  ],
  [
    Wallet,
    "Fee Collection",
    "Practise recording cash, UPI and bank payments, including partial amounts.",
  ],
  [
    Clock3,
    "Pending Fees",
    "Find overdue and partially paid accounts by month or days overdue.",
  ],
  [
    ChartColumn,
    "Reports",
    "Review collections and outstanding balances using sample records.",
  ],
  [
    MessageCircle,
    "WhatsApp Reminders",
    "Preview a reminder with the student’s overdue amount. No message is sent.",
  ],
] as const;
export const planned = [
  [
    CalendarDays,
    "Monthly Billing",
    "Generate monthly fee invoices for each student.",
  ],
  [
    ReceiptText,
    "PDF Receipts",
    "Download and share a receipt after each collection.",
  ],
  [
    UserRoundCog,
    "Institute Accounts",
    "Manage separate access for admins and accountants.",
  ],
] as const;
export const steps = [
  ["Set up your institute.", "Enter your institute name and add your logo."],
  [
    "Add students and configure fees.",
    "Group students by batch and set their monthly fees.",
  ],
  [
    "Record payments and track dues.",
    "Check each new balance and follow up on overdue fees.",
  ],
];
export const faq = [
  [
    "Can I explore MyFeeDesk for free?",
    "Yes. Open the live demo without signing up. It uses fictional students, so you can explore without entering real records.",
  ],
  [
    "How many students are included in the free plan?",
    "The planned Free plan covers up to " +
      plans[0].students +
      " active students and one admin account. Subscriptions are not open yet.",
  ],
  [
    "Can I use MyFeeDesk on my phone?",
    "Yes. Open the demo in your mobile browser. The centre Collect button starts a guided payment preview.",
  ],
  [
    "Do I need to install an application?",
    "No. MyFeeDesk runs in your phone, tablet or desktop browser.",
  ],
  [
    "Can I record partial payments?",
    "Yes, in the demo. Enter less than the outstanding amount to see the remaining balance before you confirm the simulation.",
  ],
  [
    "Can I record Cash, UPI and Bank payments?",
    "You can simulate all three methods. UPI and Bank entries allow a reference. The demo never moves money or saves a payment.",
  ],
  [
    "Can I send WhatsApp reminders?",
    "The demo lets you preview a reminder in Pending Fees. Manual sharing is planned for launch. Nothing is sent automatically.",
  ],
  [
    "What happens when I cross " + plans[0].students + " active students?",
    "At launch, institutes with more than " +
      plans[0].students +
      " active students will need a larger plan. Starter will cover up to " +
      plans[1].students +
      " active students.",
  ],
  [
    "Can I download my data?",
    "CSV export and downloadable PDF receipts are planned for launch. The current demo does not support downloads.",
  ],
  [
    "Is the current demo connected to a real database?",
    "No. All records are fictional. Payment previews and student entries are not saved. Please use sample information only.",
  ],
];
