import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Anchor, Badge, Button, Grid, Group, Modal, Paper, Stack, Text, TextInput, Typography } from '@mantine/core';
import { RichTextEditor, Link as RteLink } from '@mantine/tiptap';
import { useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { AsyncButton, confirm, fmtDate, Loading, ok, PageHeader, StatusBadge } from '../components/ui';

interface PageData { id: number; slug: string; title: string; status: string; draftHtml: string; publishedHtml: string | null; publishedAt: string | null; hasUnpublishedChanges: boolean; versions: { id: number; title: string; action: string; adminName: string | null; createdAt: string }[] }

export default function PageEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const canEdit = can('content', 'edit');
  const { data, isLoading, refetch } = useQuery({ queryKey: ['page', id], queryFn: () => api.get<PageData>(`/pages/${id}`) });
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState<{ title: string; html: string } | null>(null);
  const editor = useEditor({ extensions: [StarterKit.configure({ link: false }), RteLink.configure({ openOnClick: false, protocols: ['https', 'mailto', 'tel'] })], content: '', editable: canEdit, immediatelyRender: false });
  useEffect(() => {
    if (data && editor) {
      setTitle(data.title);
      editor.commands.setContent(data.draftHtml || '');
    }
  }, [data, editor]);
  if (isLoading || !data || !editor) return <Loading />;
  const save = async (publish: boolean) => {
    await api.put(`/pages/${data.id}`, { title, html: editor.getHTML(), publish });
    ok(publish ? 'Published. The app shows the new version now.' : 'Draft saved');
    qc.invalidateQueries({ queryKey: ['pages'] });
    refetch();
  };
  return (
    <>
      <Anchor size="sm" mb="xs" onClick={() => navigate('/pages')}><Group gap={4}><IconArrowLeft size={14} /> Pages</Group></Anchor>
      <PageHeader
        title={data.title}
        description={<Group gap="xs"><StatusBadge status={data.status} />{data.hasUnpublishedChanges && data.status === 'PUBLISHED' && <Badge color="orange" variant="light">Unpublished changes</Badge>}<Text size="sm" c="dimmed">{data.publishedAt ? `published ${fmtDate(data.publishedAt)}` : 'never published'}</Text></Group>}
        actions={canEdit && (
          <>
            {data.status === 'PUBLISHED' && <Button variant="default" color="red" onClick={() => confirm({ title: 'Unpublish?', message: 'The page disappears from the app.', danger: true, onConfirm: async () => { await api.post(`/pages/${data.id}/unpublish`); refetch(); qc.invalidateQueries({ queryKey: ['pages'] }); } })}>Unpublish</Button>}
            <AsyncButton variant="default" onClick={() => save(false)}>Save draft</AsyncButton>
            <AsyncButton onClick={() => save(true)}>Publish</AsyncButton>
          </>
        )}
      />
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 8 }}>
          <Stack>
            <TextInput label="Title" value={title} onChange={(e) => setTitle(e.currentTarget.value)} disabled={!canEdit} />
            {!data.draftHtml && <Alert color="yellow">This page is empty. The website has no {data.title.toLowerCase()}; please add your own approved text.</Alert>}
            <RichTextEditor editor={editor} mih={420}>
              <RichTextEditor.Toolbar sticky stickyOffset={60}>
                <RichTextEditor.ControlsGroup><RichTextEditor.Bold /><RichTextEditor.Italic /><RichTextEditor.Strikethrough /><RichTextEditor.ClearFormatting /></RichTextEditor.ControlsGroup>
                <RichTextEditor.ControlsGroup><RichTextEditor.H2 /><RichTextEditor.H3 /><RichTextEditor.H4 /></RichTextEditor.ControlsGroup>
                <RichTextEditor.ControlsGroup><RichTextEditor.BulletList /><RichTextEditor.OrderedList /><RichTextEditor.Blockquote /><RichTextEditor.Hr /></RichTextEditor.ControlsGroup>
                <RichTextEditor.ControlsGroup><RichTextEditor.Link /><RichTextEditor.Unlink /></RichTextEditor.ControlsGroup>
                <RichTextEditor.ControlsGroup><RichTextEditor.Undo /><RichTextEditor.Redo /></RichTextEditor.ControlsGroup>
              </RichTextEditor.Toolbar>
              <RichTextEditor.Content />
            </RichTextEditor>
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 4 }}>
          <Paper withBorder p="md">
            <Text fw={700} mb="sm">Version history</Text>
            <Stack gap="xs">
              {data.versions.map((v) => (
                <Group key={v.id} justify="space-between" wrap="nowrap">
                  <div>
                    <Text size="sm">{v.action === 'publish' ? 'Published' : v.action === 'restore' ? 'Restored' : 'Draft saved'}</Text>
                    <Text size="xs" c="dimmed">{v.adminName ?? 'System'} · {fmtDate(v.createdAt)}</Text>
                  </div>
                  <Group gap={4}>
                    <Button size="compact-xs" variant="subtle" onClick={async () => { const full = await api.get<{ title: string; html: string }>(`/pages/versions/${v.id}`); setPreview(full); }}>View</Button>
                    {canEdit && <Button size="compact-xs" variant="subtle" onClick={() => confirm({ title: 'Restore this version?', message: 'It becomes the current draft. Publish it to show it in the app.', onConfirm: async () => { await api.post(`/pages/${data.id}/restore/${v.id}`); refetch(); ok('Restored as draft'); } })}>Restore</Button>}
                  </Group>
                </Group>
              ))}
            </Stack>
          </Paper>
        </Grid.Col>
      </Grid>
      <Modal opened={!!preview} onClose={() => setPreview(null)} title={preview?.title} size="lg">
        <Typography><div dangerouslySetInnerHTML={{ __html: preview?.html ?? '' }} /></Typography>
      </Modal>
    </>
  );
}
