import PolicyEditor from '@/components/PolicyEditor';
import PageHead from '@/components/ui/PageHead';

export default function Page() {
  return (
    <>
      <PageHead title="National Rail banner">
        When it shows, for how long, for whom, where, and what it says (rail.banner.* keys), changed live with a
        reason. Who can see it at all is the flag nationalRail.banner on Feature flags.
      </PageHead>
      <PolicyEditor endpoint="rail-banner" noun="National Rail banner" />
    </>
  );
}
