import type {
  BatchOption,
  InstituteProfile,
  StudentRecord,
} from "./student-types";

export const PROTOTYPE_PLAN = {
  code: "free",
  name: "Free",
  studentLimit: 49,
};

export const PROTOTYPE_INSTITUTE: InstituteProfile = {
  name: "The Hunt Football Academy",
  codePrefix: "HFA",
  logo: "/academy.svg",
  address: "Sector 62 Sports Ground, Noida, Uttar Pradesh – 201309",
  phone: "98100 00000",
  email: "office@huntacademy.example",
  session: "2026–27",
  userName: "Neha Kapoor",
};

export const PROTOTYPE_BATCHES: BatchOption[] = [
  {
    id: "batch-u16-boys",
    className: "Senior Youth",
    name: "U-16 Boys",
    sessionName: "2026–27",
    label: "U-16 Boys",
  },
  {
    id: "batch-u15-girls",
    className: "Senior Youth",
    name: "U-15 Girls",
    sessionName: "2026–27",
    label: "U-15 Girls",
  },
  {
    id: "batch-u13-boys",
    className: "Junior Youth",
    name: "U-13 Boys",
    sessionName: "2026–27",
    label: "U-13 Boys",
  },
  {
    id: "batch-u13-girls",
    className: "Junior Youth",
    name: "U-13 Girls",
    sessionName: "2026–27",
    label: "U-13 Girls",
  },
  {
    id: "batch-u11-mixed",
    className: "Foundation",
    name: "U-11 Mixed",
    sessionName: "2026–27",
    label: "U-11 Mixed",
  },
];

type Seed = [
  name: string,
  guardian: string,
  mobile: string,
  batch: string,
  admitted: string,
  active: boolean,
  extra?: Partial<
    Pick<
      StudentRecord,
      | "admission_number"
      | "guardian_relation"
      | "father_name"
      | "mother_name"
      | "whatsapp_same"
      | "whatsapp_mobile"
      | "previous_school"
      | "date_of_birth"
      | "gender"
      | "roll_number"
      | "address"
      | "remarks"
      | "alternate_mobile"
      | "deactivated_on"
      | "deactivation_reason"
    >
  >,
];

// 32 active + 3 inactive = 35 fictional students (matches Free plan capacity: 32 / 49, 17 places available).
// Includes two families with multiple students sharing a guardian mobile number.
const seeds: Seed[] = [
  [
    "Aarav Singh",
    "Rakesh Singh",
    "9876543210",
    "batch-u16-boys",
    "2026-04-04",
    true,
    {
      admission_number: "ADM-2026-001",
      guardian_relation: "Father",
      father_name: "Rakesh Singh",
      mother_name: "Kavita Singh",
      whatsapp_same: true,
      previous_school: "Amity Public School, Noida",
      date_of_birth: "2010-08-14",
      gender: "Male",
      roll_number: "101",
      address: "B-42, Sector 62, Noida, Uttar Pradesh – 201309",
      remarks: "Trial player — to be reviewed after 3 months.",
      alternate_mobile: "9811022334",
    },
  ],
  [
    "Ananya Singh",
    "Rakesh Singh",
    "9876543210",
    "batch-u13-girls",
    "2026-04-04",
    true,
    {
      admission_number: "ADM-2026-002",
      guardian_relation: "Father",
      father_name: "Rakesh Singh",
      mother_name: "Kavita Singh",
      whatsapp_same: true,
      previous_school: "Amity Public School, Noida",
      date_of_birth: "2013-11-02",
      gender: "Female",
      roll_number: "201",
      address: "B-42, Sector 62, Noida, Uttar Pradesh – 201309",
      remarks: "Morning batch preferred.",
    },
  ],
  [
    "Rohan Verma",
    "Mahesh Verma",
    "9811223344",
    "batch-u16-boys",
    "2026-04-06",
    true,
    {
      admission_number: "ADM-2026-003",
      guardian_relation: "Father",
      father_name: "Mahesh Verma",
      mother_name: "Sunita Verma",
      date_of_birth: "2010-05-19",
      gender: "Male",
      roll_number: "102",
    },
  ],
  [
    "Pranav Kumar",
    "Rajesh Kumar",
    "9899112233",
    "batch-u13-boys",
    "2026-04-08",
    true,
    {
      admission_number: "ADM-2026-004",
      guardian_relation: "Father",
      date_of_birth: "2013-02-27",
      gender: "Male",
      roll_number: "301",
    },
  ],
  [
    "Aditya Sharma",
    "Vikas Sharma",
    "9871002200",
    "batch-u16-boys",
    "2026-04-09",
    true,
    {
      admission_number: "ADM-2026-005",
      guardian_relation: "Father",
      date_of_birth: "2010-12-03",
      gender: "Male",
      roll_number: "103",
    },
  ],
  [
    "Diya Nair",
    "Prakash Nair",
    "9958112244",
    "batch-u15-girls",
    "2026-04-10",
    true,
    {
      admission_number: "ADM-2026-006",
      guardian_relation: "Father",
      date_of_birth: "2011-06-15",
      gender: "Female",
      roll_number: "401",
      whatsapp_same: false,
      whatsapp_mobile: "9958112299",
    },
  ],
  [
    "Vihaan Gupta",
    "Sandeep Gupta",
    "9818334455",
    "batch-u16-boys",
    "2026-04-12",
    true,
    { date_of_birth: "2010-09-21", gender: "Male", roll_number: "104" },
  ],
  [
    "Myra Patel",
    "Kiran Patel",
    "9820445566",
    "batch-u15-girls",
    "2026-04-14",
    true,
    { date_of_birth: "2011-01-30", gender: "Female" },
  ],
  [
    "Kabir Mehta",
    "Anil Mehta",
    "9873556677",
    "batch-u13-boys",
    "2026-04-16",
    true,
    { date_of_birth: "2013-07-08", gender: "Male" },
  ],
  [
    "Saanvi Shah",
    "Nitin Shah",
    "9810667788",
    "batch-u13-girls",
    "2026-04-17",
    true,
    { date_of_birth: "2013-04-11", gender: "Female" },
  ],
  [
    "Ishaan Joshi",
    "Deepak Joshi",
    "9910778899",
    "batch-u16-boys",
    "2026-04-18",
    true,
    { date_of_birth: "2010-03-25", gender: "Male" },
  ],
  [
    "Arjun Iyer",
    "Subramanian Iyer",
    "9811889900",
    "batch-u13-boys",
    "2026-04-20",
    true,
    { date_of_birth: "2013-10-14", gender: "Male" },
  ],
  [
    "Riya Desai",
    "Hemant Desai",
    "9821990011",
    "batch-u15-girls",
    "2026-04-21",
    true,
    { date_of_birth: "2011-08-05", gender: "Female" },
  ],
  [
    "Karthik Reddy",
    "Venkat Reddy",
    "9845112200",
    "batch-u16-boys",
    "2026-05-02",
    true,
    { date_of_birth: "2010-11-17", gender: "Male" },
  ],
  [
    "Nisha Kapoor",
    "Sanjay Kapoor",
    "9810223311",
    "batch-u15-girls",
    "2026-05-04",
    true,
    { date_of_birth: "2011-04-22", gender: "Female" },
  ],
  [
    "Rudra Menon",
    "Arvind Menon",
    "9899334422",
    "batch-u13-boys",
    "2026-05-06",
    true,
    { date_of_birth: "2013-09-09", gender: "Male" },
  ],
  [
    "Kiara Jain",
    "Pankaj Jain",
    "9818445533",
    "batch-u11-mixed",
    "2026-05-10",
    true,
    {
      guardian_relation: "Father",
      father_name: "Pankaj Jain",
      mother_name: "Priya Jain",
      date_of_birth: "2015-05-12",
      gender: "Female",
      address: "A-14, Indirapuram, Ghaziabad – 201014",
    },
  ],
  [
    "Dev Jain",
    "Pankaj Jain",
    "9818445533",
    "batch-u13-boys",
    "2026-05-10",
    true,
    {
      guardian_relation: "Father",
      father_name: "Pankaj Jain",
      mother_name: "Priya Jain",
      date_of_birth: "2013-02-04",
      gender: "Male",
      address: "A-14, Indirapuram, Ghaziabad – 201014",
    },
  ],
  [
    "Mohit Gill",
    "Harpreet Gill",
    "9871556644",
    "batch-u16-boys",
    "2026-05-15",
    true,
    { date_of_birth: "2010-07-28", gender: "Male" },
  ],
  [
    "Tara Bose",
    "Sumit Bose",
    "9811667755",
    "batch-u13-girls",
    "2026-05-18",
    true,
    { date_of_birth: "2013-12-19", gender: "Female" },
  ],
  [
    "Yash Malik",
    "Dinesh Malik",
    "9958778866",
    "batch-u13-boys",
    "2026-06-02",
    true,
    { date_of_birth: "2013-03-07", gender: "Male" },
  ],
  [
    "Siya Khan",
    "Imran Khan",
    "9810889977",
    "batch-u11-mixed",
    "2026-06-05",
    true,
    { date_of_birth: "2015-08-23", gender: "Female" },
  ],
  [
    "Aryan Das",
    "Manoj Das",
    "9820990088",
    "batch-u16-boys",
    "2026-06-08",
    true,
    { date_of_birth: "2010-01-16", gender: "Male" },
  ],
  [
    "Meera Rao",
    "Srinivas Rao",
    "9845223399",
    "batch-u15-girls",
    "2026-06-12",
    true,
    { date_of_birth: "2011-09-29", gender: "Female" },
  ],
  [
    "Samar Kulkarni",
    "Prasad Kulkarni",
    "9873334400",
    "batch-u13-boys",
    "2026-07-01",
    true,
    { date_of_birth: "2013-06-11", gender: "Male" },
  ],
  [
    "Jiya Chatterjee",
    "Ranjan Chatterjee",
    "9811445511",
    "batch-u13-girls",
    "2026-07-04",
    true,
    { date_of_birth: "2013-01-24", gender: "Female" },
  ],
  [
    "Dhruv Bansal",
    "Alok Bansal",
    "9910556622",
    "batch-u11-mixed",
    "2026-07-09",
    true,
    { date_of_birth: "2015-10-03", gender: "Male" },
  ],
  [
    "Asha Tiwari",
    "Vinod Tiwari",
    "9818667733",
    "batch-u15-girls",
    "2026-08-03",
    true,
    { date_of_birth: "2011-11-14", gender: "Female" },
  ],
  [
    "Tejas Chauhan",
    "Ramesh Chauhan",
    "9871778844",
    "batch-u11-mixed",
    "2026-09-01",
    true,
    { date_of_birth: "2015-03-30", gender: "Male" },
  ],
  [
    "Pooja Yadav",
    "Satish Yadav",
    "9810889955",
    "batch-u13-girls",
    "2026-10-12",
    true,
    { date_of_birth: "2013-08-18", gender: "Female" },
  ],
  [
    "Harsh Mishra",
    "Ashok Mishra",
    "9899990066",
    "batch-u11-mixed",
    "2026-11-05",
    true,
    { date_of_birth: "2015-06-27", gender: "Male" },
  ],
  [
    "Kavya Saxena",
    "Vivek Saxena",
    "9811100223",
    "batch-u13-girls",
    "2026-12-08",
    true,
    { date_of_birth: "2013-05-02", gender: "Female" },
  ],
  // Inactive records (retained for history, excluded from plan capacity)
  [
    "Varun Khanna",
    "Sunil Khanna",
    "9811220099",
    "batch-u16-boys",
    "2026-01-15",
    false,
    {
      admission_number: "ADM-2025-091",
      date_of_birth: "2010-04-12",
      gender: "Male",
      remarks: "Transfer certificate issued.",
      deactivated_on: "2026-09-30",
      deactivation_reason: "Family relocated / transferred",
    },
  ],
  [
    "Ritika Sen",
    "Debasis Sen",
    "9820331188",
    "batch-u15-girls",
    "2026-02-01",
    false,
    {
      admission_number: "ADM-2025-097",
      date_of_birth: "2011-07-07",
      gender: "Female",
      remarks: "Plans to resume after Class X boards.",
      deactivated_on: "2026-10-15",
      deactivation_reason: "Paused for exams / personal reasons",
    },
  ],
  [
    "Omkar Patil",
    "Ganesh Patil",
    "9873442277",
    "batch-u13-boys",
    "2026-02-20",
    false,
    {
      date_of_birth: "2013-03-14",
      gender: "Male",
      deactivated_on: "2026-08-31",
      deactivation_reason: "Completed course / batch",
    },
  ],
];

export function createPrototypeStudents(): StudentRecord[] {
  return seeds.map(
    (
      [name, guardian_name, mobile, batch_id, admitted_on, active, extra],
      i,
    ) => {
      const seq = String(i + 1).padStart(4, "0");
      const history: NonNullable<StudentRecord["history"]> = [
        {
          id: `evt-adm-${seq}`,
          date: admitted_on,
          action: "Admitted",
          note: `Enrolled in session 2026–27.`,
          actor: "Neha Kapoor",
        },
      ];
      if (!active && extra?.deactivated_on) {
        history.unshift({
          id: `evt-deact-${seq}`,
          date: extra.deactivated_on,
          action: "Deactivated",
          note: extra.deactivation_reason ?? "Moved to inactive.",
          actor: "Neha Kapoor",
        });
      }
      return {
        id: "proto-stu-" + seq,
        student_id: "STU-" + seq,
        name,
        guardian_name,
        mobile,
        batch_id,
        admitted_on,
        active,
        whatsapp_same: true,
        created_at: admitted_on + "T09:00:00+05:30",
        updated_at: (extra?.deactivated_on ?? admitted_on) + "T10:00:00+05:30",
        history,
        ...extra,
      };
    },
  );
}

export const INITIAL_LAST_STUDENT_NUMBER = seeds.length;
