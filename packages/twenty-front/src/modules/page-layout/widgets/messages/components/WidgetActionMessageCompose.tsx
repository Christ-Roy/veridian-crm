import { myConnectedAccountsState } from '@/accounts/states/myConnectedAccountsState';
import { filterConnectedAccountsAbleToSendEmail } from '@/accounts/utils/filterConnectedAccountsAbleToSendEmail';
import { MessageChannelLogo } from '@/activities/emails/components/MessageChannelLogo';
import { useComposeEmailForTargetRecord } from '@/activities/emails/hooks/useComposeEmailForTargetRecord';
import { WidgetCardHeaderActionButton } from '@/page-layout/widgets/widget-card/components/WidgetCardHeaderActionButton';
import { useTargetRecord } from '@/ui/layout/contexts/useTargetRecord';
import { DropdownContent } from '@/ui/layout/dropdown/components/DropdownContent';
import { DropdownRoot } from '@/ui/layout/dropdown/components/DropdownRoot';
import { GenericDropdownContentWidth } from '@/ui/layout/dropdown/constants/GenericDropdownContentWidth';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useLingui } from '@lingui/react/macro';
import { isNonEmptyArray } from 'twenty-shared/utils';
import { Dropdown } from 'twenty-ui/components/navigation';
import { IconBrandGoogle, IconPlus } from 'twenty-ui/icon';
import { MessageChannelType } from '~/generated/graphql';
import { useVeridianBoitesGmail } from '@/veridian-gmail/hooks/useVeridianBoitesGmail';

export const WidgetActionMessageCompose = () => {
  const { t } = useLingui();
  const targetRecord = useTargetRecord();
  const myConnectedAccounts = useAtomStateValue(myConnectedAccountsState);
  const { openComposerWithConnectedAccount, loading } =
    useComposeEmailForTargetRecord(targetRecord);
  // Veridian (VER-296) : les boîtes Gmail reliées au Hub sont des comptes d'envoi ; « Relier une boîte Gmail » ouvre le Hub.
  const { connecter: relierGmail } = useVeridianBoitesGmail();

  const senderAccounts = filterConnectedAccountsAbleToSendEmail(
    myConnectedAccounts ?? [],
  );

  const label = t`New message`;

  return (
    <DropdownRoot
      dropdownId={`widget-action-message-compose-${targetRecord.id}`}
      type="menu"
    >
      <Dropdown.Trigger
        render={
          <WidgetCardHeaderActionButton
            Icon={IconPlus}
            label={label}
            disabled={loading}
          />
        }
      />
      <DropdownContent
        width={GenericDropdownContentWidth.Large}
        align="end"
        aria-label={t`Send from`}
      >
        {isNonEmptyArray(senderAccounts) && (
          <Dropdown.Section>
          {senderAccounts.map((connectedAccount) => (
            <Dropdown.ActionItem
              key={connectedAccount.id}
              startIcon={
                <MessageChannelLogo
                  channel={{
                    type: MessageChannelType.EMAIL,
                    provider: connectedAccount.provider,
                    applicationId: connectedAccount.applicationId,
                  }}
                />
              }
              onClick={() =>
                openComposerWithConnectedAccount(connectedAccount.id)
              }
            >
              {connectedAccount.handle}
            </Dropdown.ActionItem>
          ))}
          </Dropdown.Section>
        )}
        {isNonEmptyArray(senderAccounts) && <Dropdown.Separator />}
        <Dropdown.Section>
          <Dropdown.ActionItem startIcon={<IconBrandGoogle size={16} />} onClick={relierGmail}>
            Relier une boîte Gmail
          </Dropdown.ActionItem>
        </Dropdown.Section>
      </DropdownContent>
    </DropdownRoot>
  );
};
