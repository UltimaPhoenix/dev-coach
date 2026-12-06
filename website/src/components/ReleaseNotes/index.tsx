// The news page's list (docs/news.md): the latest releases from CHANGELOG.md, each with its version,
// its date and the bold titles of its changes, newest first; above them, on the site built from
// `develop`, the changes not released yet. Titles only, and no documentation or security group
// (UNLISTED_GROUPS): the changelog has the details and the rest. Nothing here
// is written by hand, so cutting a release is the only edit the page needs (src/lib/changelog.ts).
//
//   <ReleaseNotes />
import { usePluginData } from "@docusaurus/useGlobalData";
import clsx from "clsx";
import type { ReactNode } from "react";
import { type Change, type Changelog, formatDate, titleParts } from "../../lib/changelog";
import styles from "./styles.module.css";

function Title({ title }: { title: string }): ReactNode {
  return titleParts(title).map((part, i) =>
    part.code ? <code key={i}>{part.text}</code> : <span key={i}>{part.text}</span>,
  );
}

interface ReleaseProps {
  id: string;
  heading: string;
  when: ReactNode;
  changes: Change[];
  upcoming?: boolean;
}

function Release({ id, heading, when, changes, upcoming = false }: ReleaseProps): ReactNode {
  return (
    <section className={clsx(styles.release, upcoming && styles.upcoming)} aria-labelledby={id}>
      <h2 className={styles.heading} id={id}>
        <span className={styles.version}>{heading}</span>
        <span className={styles.when}>{when}</span>
      </h2>
      {changes.length > 0 ? (
        <ul className={styles.changes}>
          {changes.map((change) => (
            <li key={`${change.group}:${change.title}`} className={styles.change}>
              <span className={styles.group}>{change.group}</span>
              <span>
                <Title title={change.title} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.none}>Small fixes and updates only, listed in the changelog.</p>
      )}
    </section>
  );
}

export function ReleaseNotes(): ReactNode {
  const { upcoming, releases } = usePluginData("devcoach-changelog") as Changelog;
  return (
    <div className={styles.notes}>
      {upcoming.length > 0 && <Release id="next" heading="Next release" when="not released yet" changes={upcoming} upcoming />}
      {releases.map((release) => (
        <Release
          key={release.version}
          id={`v${release.version}`}
          heading={release.version}
          when={<time dateTime={release.date}>{formatDate(release.date)}</time>}
          changes={release.changes}
        />
      ))}
    </div>
  );
}
