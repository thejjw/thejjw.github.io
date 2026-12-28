/** Render the configured links independently of GitHub API availability. */
const Footer = ({ content }: { content: string }) => (
  <div className="card-body">
    <div dangerouslySetInnerHTML={{ __html: content }} />
  </div>
);

export default Footer;
