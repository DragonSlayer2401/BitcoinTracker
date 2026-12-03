'use client';

import { useCallback, useId, useState } from 'react';
import Select, { components } from 'react-select';
import { shallowEqual } from 'react-redux';
import '@/styles/selectControl.scss';

const SelectContainer = (props) => {
  const { innerProps, selectProps } = props;
  const onKeyDown = (event) => {
    // React Select consumes Escape even with a closed menu. Let the dialog handle it then.
    if (event.key !== 'Escape' || selectProps.menuIsOpen) innerProps.onKeyDown(event);
  };
  return <components.SelectContainer {...props} innerProps={{ ...innerProps, onKeyDown }} />;
};
const selectComponents = { SelectContainer };

const useMenuOptions = (options) => {
  const [menuOptions, setMenuOptions] = useState(options);
  if (
    menuOptions.length !== options.length ||
    options.some((option, index) => !shallowEqual(option, menuOptions[index]))
  ) {
    // React Select follows the highlighted option by reference as the live feeds refresh.
    const previous = new Map(menuOptions.map((option) => [option.value, option]));
    setMenuOptions(
      options.map((option) => {
        const existing = previous.get(option.value);
        return shallowEqual(existing, option) ? existing : option;
      }),
    );
  }
  return menuOptions;
};

const SearchableSelect = ({
  inputId,
  options,
  value,
  className = '',
  compact = false,
  ...props
}) => {
  const id = useId();
  const menuOptions = useMenuOptions(options);
  const [portal, setPortal] = useState(null);
  const attachControl = useCallback((node) => {
    if (node) {
      // Keep dialog options inside the active focus boundary and outside the scrolling panel.
      setPortal(node.closest('[role="dialog"]') ?? node.ownerDocument.body);
    }
  }, []);

  return (
    <div
      ref={attachControl}
      className={['tracker-select', compact && 'tracker-select-compact', className]
        .filter(Boolean)
        .join(' ')}
    >
      <Select
        instanceId={id}
        inputId={inputId ?? id}
        components={selectComponents}
        options={menuOptions}
        value={menuOptions.find((option) => option.value === value?.value) ?? null}
        classNamePrefix="tracker-select"
        menuPlacement="auto"
        menuPosition="fixed"
        menuPortalTarget={portal}
        menuShouldScrollIntoView={false}
        {...props}
        isSearchable
        unstyled
      />
    </div>
  );
};

export default SearchableSelect;
