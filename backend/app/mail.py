import smtplib
import ssl
from dataclasses import dataclass, field
from email.message import EmailMessage

from cryptography.fernet import InvalidToken
from fastapi import HTTPException

from . import config, outlook_mail, providers
from .models import EmailSettings, OutlookMailSettings


MANAGED_PORTS = (587, 2587)
QQ_HOST = "smtp.qq.com"
IMPLICIT_TLS_PORT = 465


@dataclass(frozen=True)
class SmtpSettings:
    host: str
    port: int
    username: str | None
    sender: str
    starttls: bool
    password: str | None = field(repr=False)
    managed: bool = False


class DeliveryError(OSError):
    pass


def allowed_hosts():
    return sorted({host.strip().lower().rstrip(".") for host in config.SMTP_ALLOWED_HOSTS.split(",") if host.strip()})


def managed_ports(host):
    return (IMPLICIT_TLS_PORT,) if host == QQ_HOST else MANAGED_PORTS


def settings(stored=None):
    if stored is not None:
        return SmtpSettings(stored.host, stored.port, stored.username, stored.sender,
                            stored.port != IMPLICIT_TLS_PORT, stored.encrypted_password, True)
    return SmtpSettings(config.SMTP_HOST, config.SMTP_PORT, config.SMTP_USERNAME, config.EMAIL_FROM,
                        config.SMTP_STARTTLS, config.SMTP_PASSWORD)


def send_code(db, email: str, purpose: str, code: str):
    message = EmailMessage()
    message["To"] = email
    action = "验证邮箱" if purpose == "verify" else "重置密码"
    message["Subject"] = f"DIRECTOR · {action}"
    message.set_content(f"您的验证码为 {code}，5 分钟内有效。")
    deliver(db, message)


def deliver(db, message):
    outlook = db.get(OutlookMailSettings, 1, with_for_update=True)
    if outlook is not None:
        try:
            outlook_mail.send(outlook, message)
        except outlook_mail.OutlookError as exc:
            raise DeliveryError(str(exc)) from exc
    else:
        smtp_settings = settings(db.get(EmailSettings, 1))
        message["From"] = smtp_settings.sender
        send_message(smtp_settings, message)


def send_message(smtp_settings: SmtpSettings, message: EmailMessage):
    if not smtp_settings.host:
        raise DeliveryError("请先保存 SMTP 配置")
    password = smtp_settings.password
    if smtp_settings.managed:
        if smtp_settings.host not in allowed_hosts() or smtp_settings.port not in managed_ports(smtp_settings.host):
            raise DeliveryError("该 SMTP 地址或端口未获服务器批准")
        try:
            password = providers.cipher().decrypt(password.encode()).decode()
        except (HTTPException, InvalidToken, ValueError) as exc:
            raise DeliveryError("无法读取 SMTP 密钥，请重新填写并保存") from exc
    try:
        implicit_tls = smtp_settings.port == IMPLICIT_TLS_PORT
        transport = (smtplib.SMTP_SSL(smtp_settings.host, smtp_settings.port, timeout=5, context=ssl.create_default_context())
                     if implicit_tls else smtplib.SMTP(smtp_settings.host, smtp_settings.port, timeout=5))
        with transport as smtp:
            if smtp_settings.starttls and not implicit_tls:
                smtp.starttls(context=ssl.create_default_context())
            if smtp_settings.username:
                smtp.login(smtp_settings.username, password or "")
            smtp.send_message(message)
    except smtplib.SMTPAuthenticationError as exc:
        raise DeliveryError("SMTP 认证失败，请核对用户名和授权码") from exc
    except smtplib.SMTPSenderRefused as exc:
        raise DeliveryError("服务商拒绝发件地址，请确认该地址已获发信授权") from exc
    except smtplib.SMTPRecipientsRefused as exc:
        raise DeliveryError("服务商拒绝收件地址，请核对发信权限和收件地址") from exc
    except (ssl.SSLError, smtplib.SMTPNotSupportedError) as exc:
        raise DeliveryError("无法建立 SMTP 安全连接，请核对端口和服务商设置") from exc
    except smtplib.SMTPDataError as exc:
        raise DeliveryError("服务商拒绝接收邮件，请检查发信域名、额度或服务商日志") from exc
    except OSError as exc:
        raise DeliveryError("无法连接 SMTP 服务，请核对服务器地址和端口") from exc


def send_test(db, email: str):
    message = EmailMessage()
    message["To"] = email
    message["Subject"] = "DIRECTOR · 邮件服务测试"
    message.set_content("DIRECTOR 邮件服务已成功发送测试邮件。")
    deliver(db, message)
