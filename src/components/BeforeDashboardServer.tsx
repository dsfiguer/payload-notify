import type { ServerComponentProps } from 'payload'
import type { ReactElement } from 'react'

import styles from './BeforeDashboardServer.module.css'

export const BeforeDashboardServer = async ({
  payload,
}: ServerComponentProps): Promise<ReactElement> => {
  const { docs } = await payload.find({ collection: 'example-items' })

  return (
    <div className={styles.wrapper}>
      <h2>payload-notify server component</h2>
      {docs.map((doc) => (
        <div key={doc.id}>{String(doc.title)}</div>
      ))}
    </div>
  )
}
