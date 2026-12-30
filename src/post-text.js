const EVENT_TYPE_PREFIX = /^\[post\] /;
const AT_ALL_TAG = /<at user_id="all"><\/at>/g;
const AT_USER_TAG = /<at user_id="[^"]*">([^<]*)<\/at>/g;
const UNNAMED_AT = /@ou_\w+/g;
const IMAGE = /!\[Image\]\(img_[\w-]+\)|\[Image\]/g;
const MEDIA = /\[Media(?:: file_[\w-]+)?\]/g;
const ATTACHMENT_TAG = /<(file|folder) key="[^"]*"(?: name="([^"]*)")?\/>/g;
const ATTACHMENT_LABELS = { file: '文件', folder: '文件夹' };
const NOT_DOWNLOADED = '网关未下载，此处无法查看';

export function toInboxPostText(content) {
  return content
    .replace(EVENT_TYPE_PREFIX, '')
    .replace(AT_ALL_TAG, '@所有人')
    .replace(AT_USER_TAG, '@$1')
    .replace(UNNAMED_AT, '@某人')
    .replace(IMAGE, `[图片: ${NOT_DOWNLOADED}]`)
    .replace(MEDIA, `[视频: ${NOT_DOWNLOADED}]`)
    .replace(ATTACHMENT_TAG, (tag, kind, name) => {
      const label = [ATTACHMENT_LABELS[kind], name].filter(Boolean).join(' ');
      return `[${label}: ${NOT_DOWNLOADED}]`;
    });
}
