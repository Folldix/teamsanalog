import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import nodemailer from "nodemailer";

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly configService: ConfigService) {}

  async sendMeetingInvite(to: string, subject: string, text: string, html?: string) {
    const host = this.configService.get<string>("SMTP_HOST", "");
    const port = Number(this.configService.get<string>("SMTP_PORT", "587"));
    const user = this.configService.get<string>("SMTP_USER", "");
    const pass = this.configService.get<string>("SMTP_PASS", "");
    const from = this.configService.get<string>("SMTP_FROM", "noreply@localhost");

    if (!host) {
      this.logger.log(`[email dev] to=${to}\n${subject}\n${text}`);
      return;
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass } : undefined,
    });

    await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html: html ?? text.replace(/\n/g, "<br/>"),
    });
  }
}
