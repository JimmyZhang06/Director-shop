import os
from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import DEVELOPMENT


@lru_cache
def connection():
    bucket = os.environ.get("OBJECT_STORAGE_BUCKET")
    if not bucket:
        raise ValueError("OBJECT_STORAGE_BUCKET is required")
    client = boto3.client("s3", endpoint_url=os.environ.get("OBJECT_STORAGE_ENDPOINT"),
                          region_name=os.environ.get("AWS_REGION", "us-east-1"),
                          config=Config(signature_version="s3v4", connect_timeout=3, read_timeout=8,
                                        retries={"total_max_attempts": 2},
                                        s3={"addressing_style": "path"}))
    if DEVELOPMENT and os.environ.get("OBJECT_STORAGE_CREATE_BUCKET") == "true":
        try:
            client.head_bucket(Bucket=bucket)
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
            try:
                client.create_bucket(Bucket=bucket)
            except ClientError as creation:
                if creation.response["Error"]["Code"] != "BucketAlreadyOwnedByYou":
                    raise
    return client, bucket


def put(key, data, mime):
    client, bucket = connection()
    client.put_object(Bucket=bucket, Key=key, Body=data, ContentType=mime)


def download(key, byte_range=None):
    client, bucket = connection()
    options = {"Range": byte_range} if byte_range else {}
    return client.get_object(Bucket=bucket, Key=key, **options)


def get(key):
    return download(key)["Body"]


def remove(key):
    client, bucket = connection()
    client.delete_object(Bucket=bucket, Key=key)
