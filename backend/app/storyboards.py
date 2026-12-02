from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ShotId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,48}$")]
ShortText = Annotated[str, StringConstraints(max_length=160)]
Script = Annotated[str, StringConstraints(max_length=1500)]
Prompt = Annotated[str, StringConstraints(max_length=2500)]
Duration = Annotated[int, Field(strict=True, ge=2, le=8)]
Picture = Literal["cafe", "florist", "limestone", "bottle", "droplet", "skin"]
Motion = Literal["温柔定格", "慢慢推进", "柔和横移", "轻轻拉远"]


class Shot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: ShotId
    role: ShortText
    duration: Duration
    shotSize: ShortText
    cameraMotion: Motion
    transition: ShortText
    lighting: ShortText
    script: Script
    prompt: Prompt
    image: Picture
    altImage: Picture
    image_prompt: Prompt | None = None
    video_prompt: Prompt | None = None


class StoryboardInput(BaseModel):
    shots: list[Shot] = Field(min_length=1, max_length=16)

    @model_validator(mode="after")
    def validate_shots(self):
        if len({shot.id for shot in self.shots}) != len(self.shots):
            raise ValueError("镜头 ID 必须唯一")
        if sum(shot.duration for shot in self.shots) > 120:
            raise ValueError("分镜总时长不得超过 120 秒")
        return self


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    duration: Duration | None = None
    cameraMotion: Motion | None = None
    lighting: ShortText | None = None
    script: Script | None = None
    prompt: Prompt | None = None
    image_prompt: Prompt | None = None
    video_prompt: Prompt | None = None


class Operation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["update_shot"]
    shot_id: ShotId
    changes: Changes


class AgentReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    operations: list[Operation] = Field(max_length=16)

    def apply(self, shots):
        by_id = {shot["id"]: shot.copy() for shot in shots}
        for operation in self.operations:
            changes = operation.changes.model_dump(exclude_none=True)
            if operation.shot_id not in by_id or not changes:
                raise ValueError("无效的镜头操作")
            by_id[operation.shot_id].update(changes)
        return StoryboardInput(shots=list(by_id.values())).model_dump(exclude_none=True)["shots"]
