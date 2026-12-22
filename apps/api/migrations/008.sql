create table project_purpose_defaults (
  project_id uuid not null references projects(id),
  purpose text not null check (purpose in (
    'chat', 'image_generate', 'image_edit', 'speech', 'transcription', 'realtime', 'realtime_asr',
    'vision', 'structured', 'chat_stream', 'chat_tools', 'image_detect',
    'speech_stream', 'speech_alignment', 'transcription_detailed',
    'transcription_job', 'realtime_transcript'
  )),
  alias text references models(alias) on delete set null,
  primary key (project_id, purpose)
);
insert into migrations values (8);
