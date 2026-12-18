"""Channel adapters. `get(channel)` returns the adapter for a conversation channel."""
from .base import ChannelAdapter, InboundMessage, ProviderError, SendResult, StatusUpdate  # noqa: F401
from .meta import InstagramAdapter, MessengerAdapter, WhatsAppAdapter
from .others import EmailAdapter, SmsAdapter, WebChatAdapter

ADAPTERS: dict[str, ChannelAdapter] = {a.name: a for a in [WhatsAppAdapter(), MessengerAdapter(), InstagramAdapter(), SmsAdapter(), EmailAdapter(), WebChatAdapter()]}


def get(channel: str) -> ChannelAdapter:
    return ADAPTERS[channel]


def all_status() -> list[dict]:
    return [a.status() for a in ADAPTERS.values()]
