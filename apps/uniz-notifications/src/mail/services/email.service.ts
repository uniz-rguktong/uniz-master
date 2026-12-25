import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import * as sesv2 from "@aws-sdk/client-sesv2";
import {
  generateResultPdf,
  ResultData,
  generateAttendancePdf,
  AttendanceData,
} from "../utils/pdf.util";
import {
  buildAdminActionEmail,
  buildAdminAlertEmail,
  buildAttendanceEmail,
  buildCheckpointEmail,
  buildGrievanceResolvedEmail,
  buildGrievanceSubmissionEmail,
  buildLoginAlertEmail,
  buildOtpEmail,
  buildOutingApprovalEmail,
  buildOutingRequestEmail,
  buildOutpassApprovalEmail,
  buildOutpassRequestEmail,
  buildPasswordChangeEmail,
  buildProfileUpdateEmail,
  buildResultsEmail,
  formatGrievanceCategoryLabel,
  formatStudentDisplayName,
  isActionableGrievanceDescription,
} from "@uniz/shared";
import {
  plainNoticeFromAddress,
  renderPlainNoticeText,
  type PreparedPlainNotice,
} from "./plain-notice";

// Bulk result/attendance emails are suppressed per policy (only OTP-on-demand
// uses email). When disabled we must NOT generate the per-student PDF — that was
// pure wasted CPU (one discarded PDF per student on every publish).
const RESULT_EMAILS_ENABLED = process.env.ENABLE_RESULT_EMAILS === "true";

// --- PROVIDER SELECTION ---
// AWS SES is the only mail provider. Production (DOCKER_ENV=true) requires SES
// credentials and fails at startup without them. Outside production, SES is used
// only when real credentials are set; otherwise emails are logged to the console.
const isProduction = process.env.DOCKER_ENV === "true";

const accessKeyId =
  process.env.PROD_AWS_ACCESS_KEY_NEWONE_AFTER_LEAK ||
  process.env.AWS_ACCESS_KEY_ID ||
  "";
const secretAccessKey =
  process.env.PROD_AWS_ACCESS_KEY_SECRET_NEWONE_AFTER_LEAK ||
  process.env.AWS_SECRET_ACCESS_KEY ||
  "";
const hasSesCredentials =
  accessKeyId.length > 0 &&
  secretAccessKey.length > 0 &&
  accessKeyId !== "placeholder" &&
  secretAccessKey !== "placeholder";

const isLocalCompose = process.env.UNIZ_LOCAL_COMPOSE === "true";

if (isProduction && !hasSesCredentials && !isLocalCompose) {
  throw new Error(
    "[MAIL-SES] AWS credentials missing: AWS SES is required in production",
  );
}

let sesTransporter: Transporter | null = null;

if (hasSesCredentials) {
  const sesClient = new sesv2.SESv2Client({
    region: process.env.AWS_REGION || "ap-south-1",
    credentials: { accessKeyId, secretAccessKey },
  });

  sesTransporter = nodemailer.createTransport({
    SES: {
      sesClient,
      SendEmailCommand: sesv2.SendEmailCommand,
    },
  } as any);

  console.log(
    `[MAIL-SES] SES v3 Transporter Initialized with key prefix: ${accessKeyId.substring(0, 5)}...`,
  );
}

// Local development without SES: emails are logged, not sent.
const consoleTransporter: Transporter = nodemailer.createTransport({
  jsonTransport: true,
});

const getTransporter = (): Transporter => sesTransporter || consoleTransporter;

export function activeMailProvider(): "SES" | "NONE" {
  return sesTransporter ? "SES" : "NONE";
}

console.log(`[MAIL] Transporter Initialized.`);
console.log(
  `[MAIL] Active Provider: ${sesTransporter ? "AWS SES" : "none (console log only)"}`,
);

// --- RESEND SETUP ---
// --- EMAIL DELIVERY SETUP ---
// Unified email sender (AWS SES)
const sendEmailUnified = async (options: {
  from: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: any[];
}): Promise<boolean> => {
  const provider = activeMailProvider();
  const transporter = getTransporter();
  try {
    const info = await transporter.sendMail({
      ...options,
      headers: {
        "X-Entity-Ref-ID": `uniz-${Date.now()}`,
        "X-Priority": "1 (Highest)",
        "X-Mailer": "UniZ-Mail-Engine",
      },
    });

    console.log(
      `[MAIL-SUCCESS] [${provider}] ID=${info.messageId}, To=${options.to}, Subject="${options.subject}"`,
    );
    return true;
  } catch (err: any) {
    // Classification of errors for robustness during surges
    if (err.message?.includes("Throttling") || err.code === "Throttling") {
      console.error(
        `[MAIL-CRITICAL] [${provider}] SES Rate Limit Exceeded. Surge protection active.`,
      );
    } else if (
      err.message?.includes("Blacklisted") ||
      err.name === "MessageRejected"
    ) {
      console.error(
        `[MAIL-BOUNCE] [${provider}] Recipient ${options.to} rejected/bounced. Flagging for review.`,
      );
      // TODO: Implement DB flag for invalid email if we add a persistence layer here
    } else {
      console.error(
        `[MAIL-ERROR] [${provider}] Delivery failed for ${options.to}:`,
        err.message,
      );
    }
    return false;
  }
};

// Logic moved to simplified sendEmailUnified above

export async function sendPlainNoticeEmail(
  notice: PreparedPlainNotice,
): Promise<boolean> {
  return sendEmailUnified({
    from: plainNoticeFromAddress(),
    to: notice.to,
    subject: notice.subject,
    html: notice.html,
    text: renderPlainNoticeText(notice.text),
  });
}

// Layout and copy live in @uniz/shared email-messages.

export const sendOtpEmail = async (
  email: string,
  username: string,
  otp: string,
): Promise<boolean> => {
  try {
    const rendered = buildOtpEmail({ username, otp });
    const success = await sendEmailUnified({
      from: '"uniZ" <no-reply@rguktong.in>',
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    return success;
  } catch (error) {
    console.error(`Failed to send OTP email:`, error);
    return false;
  }
};

export const sendLoginNotification = async (
  email: string,
  username: string,
  ipAddress?: string,
): Promise<boolean> => {
  try {
    const timestamp = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    });
    const rendered = buildLoginAlertEmail({ username, timestamp, ipAddress });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Login notification suppressed for ${username}`);
    return true;
  } catch (error) {
    console.error(`Failed to send login notification:`, error);
    return false;
  }
};

export const sendOutpassRequestNotification = async (
  email: string,
  username: string,
  reason: string,
  fromDate: string,
  toDate: string,
): Promise<boolean> => {
  try {
    const rendered = buildOutpassRequestEmail({
      username,
      reason,
      fromDate,
      toDate,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Outpass notification suppressed for ${username}`);
    return true;
  } catch (error) {
    console.error(`Failed to send outpass request notification:`, error);
    return false;
  }
};

export const sendOutingRequestNotification = async (
  email: string,
  username: string,
  reason: string,
  fromDate: string,
  toDate: string,
): Promise<boolean> => {
  try {
    const rendered = buildOutingRequestEmail({
      username,
      reason,
      fromDate,
      toDate,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Outing notification suppressed for ${username}`);
    return true;
  } catch (error) {
    console.error(`Failed to send outing request notification:`, error);
    return false;
  }
};

export const sendOutpassApprovalNotification = async (
  email: string,
  username: string,
  status: "approved" | "rejected" | "forwarded",
  approver: string,
  comment?: string,
): Promise<boolean> => {
  try {
    const rendered = buildOutpassApprovalEmail({
      username,
      status,
      approver,
      comment,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Outpass approval suppressed for ${username}`);
    return true;
  } catch (error) {
    return false;
  }
};

export const sendOutingApprovalNotification = async (
  email: string,
  username: string,
  status: "approved" | "rejected" | "forwarded",
  approver: string,
  comment?: string,
): Promise<boolean> => {
  try {
    const rendered = buildOutingApprovalEmail({
      username,
      status,
      approver,
      comment,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Outing approval suppressed for ${username}`);
    return true;
  } catch (error) {
    return false;
  }
};

export const sendCheckpointNotification = async (
  email: string,
  username: string,
  type: "check_in" | "check_out",
  time: string,
): Promise<boolean> => {
  try {
    const action = type === "check_in" ? "Checked In" : "Checked Out";
    const rendered = buildCheckpointEmail({ username, action, time });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Checkpoint notification suppressed for ${username}`);
    return true;
  } catch (error) {
    return false;
  }
};

export const sendResultEmail = async (
  email: string,
  username: string,
  name: string,
  branch: string,
  campus: string,
  semesterId: string,
  grades: any[],
): Promise<boolean> => {
  try {
    // Skip the expensive PDF generation entirely while emails are suppressed.
    if (!RESULT_EMAILS_ENABLED) {
      console.log(`[MAIL] Result email suppressed for ${username}`);
      return true;
    }

    const rendered = buildResultsEmail({
      name: name || username,
      semesterId,
    });
    const pdfBuffer = await generateResultPdf({
      username,
      name: name || username,
      branch: branch || "N/A",
      campus: campus || "RGUKT",
      semesterId,
      grades,
    });
    void rendered;
    void pdfBuffer;

    console.log(`[MAIL] Result email suppressed for ${username}`);
    return true;
  } catch (error: any) {
    console.error(`Failed to send result email:`, error.message);
    return false;
  }
};

export const sendAttendanceReportEmail = async (
  email: string,
  username: string,
  name: string,
  branch: string,
  campus: string,
  semesterId: string,
  records: any[],
): Promise<boolean> => {
  try {
    // Skip the expensive PDF generation entirely while emails are suppressed.
    if (!RESULT_EMAILS_ENABLED) {
      console.log(`[MAIL] Attendance email suppressed for ${username}`);
      return true;
    }

    const rendered = buildAttendanceEmail({
      name: name || username,
      semesterId,
    });
    const pdfBuffer = await generateAttendancePdf({
      username,
      name,
      branch,
      campus: campus || "RGUKT",
      semesterId,
      records,
    });
    void rendered;
    void pdfBuffer;

    console.log(`[MAIL] Attendance email suppressed for ${username}`);
    return true;
  } catch (error: any) {
    console.error(`Failed to send attendance email:`, error.message);
    return false;
  }
};

export const sendNewRequestAlertToAdmin = async (
  adminEmail: string,
  studentName: string,
  studentId: string,
  reason: string,
  type: string = "outpass",
): Promise<boolean> => {
  try {
    const rendered = buildAdminAlertEmail({
      studentName,
      studentId,
      reason,
      type,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Admin alert suppressed`);
    return true;
  } catch (error) {
    console.error(`Failed to send admin alert:`, error);
    return false;
  }
};

export const sendGrievanceSubmissionNotification = async (
  email: string,
  category: string,
  ticketId: string,
): Promise<boolean> => {
  try {
    const rendered = buildGrievanceSubmissionEmail({ category, ticketId });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Grievance ack suppressed`);
    return true;
  } catch (error) {
    console.error(`Failed to send grievance ack:`, error);
    return false;
  }
};

export const sendGrievanceResolvedNotification = async (
  email: string,
  studentName: string,
  category: string,
  description: string,
): Promise<boolean> => {
  try {
    const safeName = formatStudentDisplayName(studentName);
    const categoryLabel = formatGrievanceCategoryLabel(category);
    const actionable = isActionableGrievanceDescription(description);
    const rendered = buildGrievanceResolvedEmail({
      studentName: safeName,
      category,
      categoryLabel,
      actionable,
    });

    return await sendEmailUnified({
      from: '"uniZ SWO" <no-reply@rguktong.in>',
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  } catch (error) {
    console.error(`Failed to send grievance resolved email:`, error);
    return false;
  }
};

export const sendActionConfirmationToAdmin = async (
  adminEmail: string,
  action: "approved" | "rejected",
  studentName: string,
  studentId: string,
  type: "outing" | "outpass" = "outpass",
): Promise<boolean> => {
  try {
    const rendered = buildAdminActionEmail({
      action,
      studentName,
      studentId,
      type,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Admin confirmation suppressed`);
    return true;
  } catch (error) {
    return false;
  }
};

export const sendPasswordChangeNotification = async (
  email: string,
  username: string,
): Promise<boolean> => {
  try {
    const timestamp = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    });
    const rendered = buildPasswordChangeEmail({ username, timestamp });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Password change alert suppressed for ${username}`);
    return true;
  } catch (error) {
    return false;
  }
};

export const sendProfileUpdateNotification = async (
  email: string,
  username: string,
  updatedFields: string[],
): Promise<boolean> => {
  try {
    const timestamp = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    });
    const rendered = buildProfileUpdateEmail({
      username,
      timestamp,
      updatedFields,
    });
    void rendered;

    // Disabled per user policy: only OTP-on-demand uses email
    console.log(`[MAIL] Profile update alert suppressed for ${username}`);
    return true;
  } catch (error) {
    return false;
  }
};
