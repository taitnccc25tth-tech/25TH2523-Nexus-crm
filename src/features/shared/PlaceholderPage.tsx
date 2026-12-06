import { Construction } from 'lucide-react'
import { EmptyState } from '../../components/feedback/States'
import { Alert, Badge, PageHeader } from '../../components/ui'

export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="NexusCRM Workspace"
        title={title}
        description={description}
        actions={
          <Badge tone="neutral" dot>
            Chưa kết nối
          </Badge>
        }
      />

      <Alert tone="info">
        <strong className="font-semibold">Khung giao diện — chưa có nghiệp vụ dữ liệu.</strong>{' '}
        Phân hệ này sẽ được triển khai ở giai đoạn tiếp theo. Hiện chưa có CRUD, dữ liệu giả hoặc
        thao tác lưu nào được bật.
      </Alert>

      <section className="card placeholder-card">
        <EmptyState
          icon={<Construction size={21} />}
          title="Chưa có dữ liệu được kết nối"
          description="Khi tích hợp backend hoàn tất, nội dung và trạng thái tải hoặc lỗi của phân hệ sẽ được hiển thị tại đây."
        />
      </section>
    </section>
  )
}
