create table purpose_defaults (
  purpose text primary key check (purpose in (
    'vision', 'structured', 'chat_stream', 'chat_tools', 'image_detect',
    'speech_stream', 'speech_alignment', 'transcription_detailed',
    'transcription_job', 'realtime_transcript'
  )),
  alias text references models(alias) on delete set null
);
insert into migrations values (6);
