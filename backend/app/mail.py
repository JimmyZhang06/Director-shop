import smtplib
import ssl
from email.message import EmailMessage

from . import config


def send_code(email: str, purpose: str, code: str):
    message = EmailMessage()
    message["From"] = config.EMAIL_FROM
    message["To"] = email
    action = "验证邮箱" if purpose == "verify" else "重置密码"
    message["Subject"] = f"DIRECTOR · {action}"
    message.set_content(f"您的验证码为 {code}，5 分钟内有效。")
    send_message(message)


def send_message(message: EmailMessage):
    if not config.SMTP_HOST:
        raise OSError("SMTP is not configured")
    with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=5) as smtp:
        if config.SMTP_STARTTLS:
            smtp.starttls(context=ssl.create_default_context())
        if config.SMTP_USERNAME:
            smtp.login(config.SMTP_USERNAME, config.SMTP_PASSWORD or "")
        smtp.send_message(message)


def send_test(email: str):
    message = EmailMessage()
    message["From"] = config.EMAIL_FROM
    message["To"] = email
    message["Subject"] = "DIRECTOR · 邮件服务测试"
    message.set_content("DIRECTOR 邮件服务已成功发送测试邮件。")
    send_message(message)
