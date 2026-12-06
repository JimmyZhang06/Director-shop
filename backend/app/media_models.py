"""Input modes supported by the media generation adapters."""

FAL_QUEUE = "https://queue.fal.run"
FAL_TEXT_VIDEO = "fal-ai/kling-video/v3/standard/text-to-video"
FAL_IMAGE_VIDEO = "fal-ai/kling-video/v3/standard/image-to-video"
FAL_TEXT_IMAGE = "fal-ai/flux-pro/kontext/text-to-image"
FAL_REFERENCE_IMAGE = "fal-ai/flux-pro/kontext"

DASHSCOPE_KIND = "dashscope_media"
DASHSCOPE_ORIGIN = "https://dashscope.aliyuncs.com"
DASHSCOPE_TEXT_VIDEO = "wan2.6-t2v"
DASHSCOPE_IMAGE_VIDEO = "wan2.6-i2v-flash"
DASHSCOPE_IMAGE = "wan2.7-image"

CAPABILITIES = {
    "image": "image.generate",
    "reference_image": "image.generate",
    "text_video": "video.generate",
    "image_video": "video.generate",
}
MODELS = {
    "fal_video": {"image": FAL_TEXT_IMAGE, "reference_image": FAL_REFERENCE_IMAGE,
                  "text_video": FAL_TEXT_VIDEO, "image_video": FAL_IMAGE_VIDEO},
    DASHSCOPE_KIND: {"image": DASHSCOPE_IMAGE, "reference_image": DASHSCOPE_IMAGE,
                     "text_video": DASHSCOPE_TEXT_VIDEO, "image_video": DASHSCOPE_IMAGE_VIDEO},
}


def model_options(kind):
    return {capability: {model for mode, model in MODELS[kind].items() if CAPABILITIES[mode] == capability}
            for capability in set(CAPABILITIES.values())}


def matches(mode, model, provider):
    return MODELS.get(provider.kind, {}).get(mode) == model.model_id
