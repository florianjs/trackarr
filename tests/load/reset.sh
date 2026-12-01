#!/bin/bash
docker exec trackarr-db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -q -U $POSTGRES_USER -d $POSTGRES_DB -Atc "truncate users, torrents, forum_categories, forum_topics, forum_posts, torrent_comments, conversations, conversation_members, private_messages, shout_messages, hnr_tracking, torrent_stats cascade"' 2>&1 | grep -v NOTICE
