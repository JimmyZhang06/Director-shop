from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..storyboards import AgentReply, Operation, Shot, StoryboardInput


class AgentPlan(AgentReply):
    """Internal plan restricted to the existing storyboard operation whitelist."""

    intent: Literal["reply_only", "edit_shot", "revise_storyboard"]

    @classmethod
    def from_reply(cls, reply):
        data = reply.model_dump()
        return cls.model_validate({**data, "intent": cls.intent_for(reply.operations)})

    @staticmethod
    def intent_for(operations):
        shot_count = len({operation.shot_id for operation in operations})
        return "revise_storyboard" if shot_count > 1 else "edit_shot" if shot_count else "reply_only"

    @model_validator(mode="after")
    def check_intent(self):
        if self.intent != self.intent_for(self.operations):
            raise ValueError("计划意图与镜头操作不一致")
        return self


Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
Message = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class StoryboardPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    intent: Literal["ask_question", "create_storyboard", "edit_shot", "revise_storyboard"]
    message: Message
    questions: list[Question] = Field(max_length=4)
    operations: list[Operation] = Field(max_length=16)
    shots: list[Shot] = Field(max_length=16)

    def proposed_shots(self, current):
        if self.intent == "ask_question" and self.questions and not (self.operations or self.shots):
            return current
        if self.intent == "create_storyboard" and self.shots and not (self.operations or self.questions):
            return StoryboardInput(shots=self.shots).model_dump(exclude_none=True)["shots"]
        if self.intent in {"edit_shot", "revise_storyboard"} and self.operations and not (self.shots or self.questions):
            return AgentPlan(message=self.message, intent=self.intent, operations=self.operations).apply(current)
        raise ValueError("无效的分镜方案")
